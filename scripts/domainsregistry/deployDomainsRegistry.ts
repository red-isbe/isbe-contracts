/* -----------------------------------------------------------------------------------
Copyright (c) 2025 Comunidad de Madrid & Alastria
Licensed under the Apache License, Version 2.0 (the "License");
You may not use this file except in compliance with the License.
You may obtain a copy of the License at
http://www.apache.org/licenses/LICENSE-2.0
Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
----------------------------------------------------------------------------------- */
import {
    Contract,
    Provider,
    ZeroAddress,
    getAddress,
    id,
    isHexString,
} from 'ethers'
import type { Artifact } from 'hardhat/types'
import type { ISignatureProvider } from '../../tasks/deployment/providers/ISignatureProvider'
import { buildConfigurationId } from '../utils/buildConfigurationId'
import { deployBusinessLogic } from '../businessLogic/deployBusinessLogic'
import { deployUseCaseWithSignatureProvider } from '../proxyFactory/deployUseCase'
import { setConfig } from '../configMgmt/setConfig'
import {
    ACCESS_CONTROL_RESOLVER_KEY,
    ACCESS_CONTROL_DID_RESOLVER_KEY,
    PAUSE_RESOLVER_KEY,
    ISBE_CUT_RESOLVER_KEY,
    ISBE_LOUPE_RESOLVER_KEY,
    CONFIGURATION_MANAGER_ROLE,
    DEFAULT_ADMIN_ROLE,
    ISBE_ROLE,
} from '../../utils/constants'

const key = id('isbe.contracts.domains.registry.resolver.key')
const role = id('isbe.contracts.role.domains.registry')
const configId = buildConfigurationId(
    id('isbe.contracts.configuration.domains.registry'),
    [key]
)

// The factory adds these shared facets when it publishes a configuration.
const defaultFacets = new Set([
    ACCESS_CONTROL_RESOLVER_KEY,
    ACCESS_CONTROL_DID_RESOLVER_KEY,
    PAUSE_RESOLVER_KEY,
    ISBE_CUT_RESOLVER_KEY,
    ISBE_LOUPE_RESOLVER_KEY,
])
function registryVersion(
    entries: readonly { businessId: string; version: bigint }[]
) {
    const business = entries.filter(
        (entry) => !defaultFacets.has(entry.businessId)
    )
    if (
        business.length !== 1 ||
        business[0].businessId !== key ||
        business[0].version === 0n
    )
        throw new Error('Unexpected registry configuration')
    return Number(business[0].version)
}

function address(value: string) {
    const normalized = getAddress(value)
    if (normalized === ZeroAddress)
        throw new Error('Expected a nonzero address')
    return normalized
}

export function prepareRegistryPlan(
    diamond: string,
    account: string,
    operator: string | undefined,
    extraRoles: unknown,
    extraMembers: unknown
) {
    if (
        !Array.isArray(extraRoles) ||
        !Array.isArray(extraMembers) ||
        extraRoles.length !== extraMembers.length
    )
        throw new Error(
            'Expected equally sized JSON arrays for roles and member lists'
        )
    const roles = [role]
    const members = [[address(operator ?? account)]]
    for (const [i, value] of extraRoles.entries()) {
        if (
            !isHexString(value, 32) ||
            [
                DEFAULT_ADMIN_ROLE,
                ISBE_ROLE,
                CONFIGURATION_MANAGER_ROLE,
                ...roles,
            ].some((r) => r.toLowerCase() === value.toLowerCase())
        )
            throw new Error('Invalid, duplicate or reserved role at index ' + i)
        if (!Array.isArray(extraMembers[i]) || !extraMembers[i].length)
            throw new Error('Expected members for role ' + value)
        roles.push(value.toLowerCase())
        members.push(extraMembers[i].map(address))
    }
    return {
        diamond: address(diamond),
        account: address(account),
        configId,
        key,
        roles,
        members,
    }
}

export async function deployDomainsRegistry(
    plan: ReturnType<typeof prepareRegistryPlan>,
    artifact: Artifact,
    rpc: Provider,
    signing: ISignatureProvider,
    log: (message: string) => void,
    gasPrice?: bigint
) {
    const { IIsbeFactory__factory, AccessControlFacet__factory } =
        await import('../../typechain-types')
    const factory = IIsbeFactory__factory.connect(plan.diamond, rpc)
    const trace = async <T>(label: string, call: () => Promise<T>) => {
        log('Calling ' + label)
        try {
            const result = await call()
            log(
                'Completed ' +
                    label +
                    ': ' +
                    JSON.stringify(result, (_, v) =>
                        typeof v === 'bigint' ? v.toString() : v
                    )
            )
            return result
        } catch (error) {
            throw new Error(
                label +
                    ' failed: ' +
                    (error instanceof Error ? error.message : String(error))
            )
        }
    }

    const confirmedNonce = await trace(
        `eth_getTransactionCount(${plan.account}, latest)`,
        () => rpc.getTransactionCount(plan.account, 'latest')
    )
    const pendingNonce = await trace(
        `eth_getTransactionCount(${plan.account}, pending)`,
        () => rpc.getTransactionCount(plan.account, 'pending')
    )
    const balance = await trace(
        `eth_getBalance(${plan.account}, latest) [wei]`,
        () => rpc.getBalance(plan.account)
    )
    if (pendingNonce > confirmedNonce) {
        throw new Error(
            `Pending transactions for ${plan.account} (latest nonce ${confirmedNonce}, pending nonce ${pendingNonce}). Confirmed balance: ${balance} wei. Check the submitted transaction hash and its receipt before retrying.`
        )
    }
    if (pendingNonce < confirmedNonce) {
        throw new Error(
            `Inconsistent account nonces for ${plan.account}. Retry on a synchronized node.`
        )
    }

    // Only resume configurations owned by this single-instance deployment flow.
    const existing = await trace('factory.getConfiguration(version=1)', () =>
        factory.getConfiguration(configId, 1)
    )
    const latest = await trace('factory.getConfiguration(version=2)', () =>
        factory.getConfiguration(configId, 2)
    )
    if (latest.length)
        throw new Error(
            'Multiple configuration versions exist. Inspect deployed proxies before continuing.'
        )
    const versions = await trace('factory.getBusinessLogicVersions', () =>
        factory.getBusinessLogicVersions(key)
    )
    let version = existing.length ? registryVersion(existing) : versions.length
    let implementation = versions[version - 1]
    if (implementation) {
        const matches = await trace(
            'eth_getCode: compare facet bytecode ' + implementation,
            async () =>
                (await rpc.getCode(implementation)).toLowerCase() ===
                artifact.deployedBytecode.toLowerCase()
        )
        if (!matches)
            throw new Error(
                'Existing implementation differs from the compiled facet'
            )
    } else {
        if (existing.length)
            throw new Error('Configured implementation missing')
        const gasLimit =
            signing.getCurveType() === 'secp256r1' ? 3000000n : 15000000n
        if (gasPrice !== undefined && balance < gasLimit * gasPrice) {
            throw new Error(
                `factory.deploy: insufficient funds for upfront gas. Account ${plan.account} has ${balance} wei; ${gasLimit} gas × ${gasPrice} wei requires ${gasLimit * gasPrice} wei. Transaction not sent.`
            )
        }
        await trace('eth_estimateGas(factory.deploy)', () =>
            rpc.estimateGas({
                from: plan.account,
                to: plan.diamond,
                gasLimit,
                gasPrice,
                data: factory.interface.encodeFunctionData('deploy', [
                    key,
                    artifact.bytecode,
                ]),
            })
        )
        const deployed = await trace('factory.deploy → Deployed', () =>
            deployBusinessLogic(key, artifact.bytecode, plan.diamond, signing)
        )
        implementation = deployed.businessAddress
        version = Number(deployed.version)
    }
    let configVersion = 1
    if (!existing.length) {
        if (signing.getCurveType() === 'secp256r1') {
            // Use the selected provider for raw transactions, including KMS-backed keys.
            const data = factory.interface.encodeFunctionData(
                'setConfiguration',
                [configId, [{ businessId: key, version }]]
            )
            const hash = await trace(
                'factory.setConfiguration → transaction hash',
                async () =>
                    (
                        await signing.sendTransaction({
                            to: plan.diamond,
                            data,
                            gasLimit: 15000000n,
                        })
                    ).hash
            )
            configVersion = await trace(
                'ConfigurationSet receipt ' + hash,
                async () => {
                    const receipt = await signing.waitForTransaction(hash)
                    if (!receipt)
                        throw new Error(
                            `No receipt for ${hash}; inclusion is unconfirmed.`
                        )
                    if (receipt.status !== 1)
                        throw new Error(
                            `Transaction ${hash} reverted in block ${receipt.blockNumber}`
                        )
                    for (const entry of receipt.logs) {
                        if (getAddress(entry.address) !== plan.diamond) continue
                        const parsed = factory.interface.parseLog(entry)
                        if (
                            parsed?.name === 'ConfigurationSet' &&
                            parsed.args.configurationId === configId
                        )
                            return Number(parsed.args.version)
                    }
                    throw new Error('ConfigurationSet event missing')
                }
            )
        } else {
            const result = await trace(
                'factory.setConfiguration → ConfigurationSet',
                async () =>
                    setConfig(
                        configId,
                        [key],
                        [version],
                        plan.diamond,
                        await signing.getSigner()
                    )
            )
            configVersion = Number(result.version)
        }
    }
    const composition = await trace(
        'factory.getConfiguration(version=' + configVersion + ')',
        () => factory.getConfiguration(configId, configVersion)
    )
    if (registryVersion(composition) !== version)
        throw new Error('Published configuration mismatch')
    const proxies = await trace(
        'factory.getDeployedProxiesByConfiguration',
        () => factory.getDeployedProxiesByConfiguration(configId, configVersion)
    )
    if (proxies.length > 1)
        throw new Error(
            'Multiple registry proxies already exist: ' + proxies.join(', ')
        )
    let proxy = proxies.length ? proxies[0] : undefined
    if (!proxy) {
        const result = await trace(
            'factory.deployUseCase → UseCaseDeployed',
            () =>
                deployUseCaseWithSignatureProvider(
                    configId,
                    configVersion,
                    plan.roles,
                    plan.members,
                    [],
                    [],
                    plan.diamond,
                    signing
                )
        )
        proxy = result.proxy
    }
    const selected = await trace(
        'factory.getConfigurationByProxy(' + proxy + ')',
        () => factory.getConfigurationByProxy(proxy)
    )
    if (
        selected.configurationId_ !== configId ||
        selected.version_ !== BigInt(configVersion)
    )
        throw new Error('Proxy configuration mismatch')
    const access = AccessControlFacet__factory.connect(proxy, rpc)
    for (const [i, requested] of plan.roles.entries())
        for (const member of plan.members[i]) {
            if (
                !(await trace(
                    'proxy.hasRole(' + requested + ', ' + member + ')',
                    () => access.hasRole(requested, member)
                ))
            )
                throw new Error(
                    'Proxy does not grant the requested role to ' + member
                )
        }
    const registry = new Contract(proxy, artifact.abi, rpc)
    await trace('proxy.getDomains(0, 1)', () => registry.getDomains(0, 1))
    return {
        proxy,
        implementation,
        businessVersion: version,
        configId,
        configVersion,
        reusedProxy: proxies.length === 1,
    }
}
