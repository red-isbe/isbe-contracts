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
import { Contract, Interface, getAddress, type Provider } from 'ethers'
import { ISignatureProvider } from '../../tasks/deployment/providers/ISignatureProvider'
import { isValidBytesAndLength } from '../utils/validation'
import {
    CONFIGURATION_MANAGER_ROLE,
    DEFAULT_ADMIN_ROLE,
    type NetworkIdentity,
    type UpgradeDiff,
    checkConfiguration,
    checkNetworkIdentity,
    declaredInterfaces,
    diffRoles,
    diffRouting,
    diffSelectorMaps,
    checkUpgradePolicy,
    hasRole,
    isPaused,
    readConfigurationInterfaces,
    readConfigurationRouting,
    readNetworkIdentity,
    readProxyInterfaces,
    readProxyRouting,
    readRoleMembers,
    sameAddress,
} from './upgradeSafety'

// keccak256('isbe.contracts.isbe.proxy.storage'): IsbeProxyStorage { configurationId; version }
const ISBE_PROXY_STORAGE_POSITION = BigInt(
    '0x04fb5b1674918eac185959cfae932d99373bdf254d85286d6561bd7c87ae22e8'
)
// keccak256('isbe.contracts.isbe.factory.storage'): the configuration management contract
const ISBE_FACTORY_STORAGE_POSITION =
    '0xf18df51d58cf839810651e76968ddc504b87839e67b92222df77a61aa4446f7b'

/** A switch without init calls uses ~61k gas (test/ProofUpgrade.spec.ts); the rest is room for them. */
const SET_CONFIGURATION_GAS_LIMIT = 500_000n

const ISBE_CUT_INTERFACE = new Interface([
    'function setIsbeProxyConfiguration(address configurationManagement, bytes32 configurationId, uint256 version, address[] init, bytes[] data)',
    'event IsbeProxyConfigurationSet(address configurationManagement, bytes32 configurationId, uint256 version, address[] initAddresses, bytes[] initData)',
])
const PROXY_FACTORY_ABI = [
    'function getConfigurationByProxy(address proxy) view returns (bytes32 configurationId, uint256 version)',
]

export interface IsbeProxyConfiguration {
    /** Configuration management contract the proxy resolves its facets from (0x15BE) */
    configurationManagement: string
    configurationId: string
    /** 0 follows the latest configuration version; any other value is pinned */
    version: bigint
}

/**
 * Reads the configuration a use case proxy actually runs on, from its own storage.
 * IsbeLoupeFacet has no getter for it, and the ProxyFactory index
 * (getConfigurationByProxy) is written once, at deployment: it does not follow
 * setIsbeProxyConfiguration.
 */
export async function getIsbeProxyConfiguration(
    provider: Provider,
    proxy: string
): Promise<IsbeProxyConfiguration> {
    if (!isValidBytesAndLength(proxy, 20))
        throw new Error(`Invalid proxy address: ${proxy}`)
    const [factorySlot, configurationId, version] = await Promise.all([
        provider.getStorage(proxy, ISBE_FACTORY_STORAGE_POSITION),
        provider.getStorage(proxy, ISBE_PROXY_STORAGE_POSITION),
        provider.getStorage(proxy, ISBE_PROXY_STORAGE_POSITION + 1n),
    ])
    return {
        configurationManagement: getAddress('0x' + factorySlot.slice(26)),
        configurationId,
        version: BigInt(version),
    }
}

/** What the ProxyFactory recorded for the proxy when it deployed it. */
export async function getIndexedConfiguration(
    provider: Provider,
    factory: string,
    proxy: string
): Promise<{ configurationId: string; version: bigint }> {
    const proxyFactory = new Contract(factory, PROXY_FACTORY_ABI, provider)
    const [configurationId, version] = (await proxyFactory.getFunction(
        'getConfigurationByProxy'
    )(proxy)) as [string, bigint]
    return { configurationId, version }
}

export interface SetIsbeProxyConfigurationOptions {
    proxy: string
    /** Configuration management contract (0x15BE). Must be the one the proxy already uses. */
    configurationManagement: string
    /** Must be the configuration id the proxy already runs: only the version changes. */
    configurationId: string
    /** Target configuration version. Never 0: a switch pins the proxy. */
    version: bigint
    /** Network the operator means to act on. */
    expectedChainId: bigint
    /** Hash of block 0; environments can share a chain id. */
    expectedGenesisHash?: string
    /** The version the proxy must be on before the switch (0 if it follows the latest). */
    expectedCurrentVersion: bigint
    /** Business ids whose facets may change (UpgradePolicy). */
    allowedBusinessIds: string[]
    /** The facet the allowed business id must be served by after the switch. */
    expectedFacet?: string
    /** Roles, besides DEFAULT_ADMIN_ROLE and CONFIGURATION_MANAGER_ROLE, whose members must not change. */
    watchRoles?: string[]
    init?: string[]
    data?: string[]
    /** Init calls delegatecall into the proxy (the contract only accepts facets of the target configuration): refused unless allowed. */
    allowInit?: boolean
    /** Run every check and the simulation, send nothing. */
    dryRun?: boolean
    /**
     * Dry run only: simulate as this account instead of the signer, e.g. the configuration
     * management contract, which holds CONFIGURATION_MANAGER_ROLE, before any role is lent.
     */
    simulateFrom?: string
}

export interface SetIsbeProxyConfigurationResult {
    dryRun: boolean
    network: NetworkIdentity
    proxy: string
    operator: string
    simulatedFrom: string
    previous: IsbeProxyConfiguration
    target: IsbeProxyConfiguration
    diff: UpgradeDiff
    targetSelectors: Record<string, string>
    interfaces: Record<string, boolean>
    roles: Record<string, string[]>
    gasEstimate: bigint
    calldata: string
    transactionHash?: string
    blockNumber?: number
    gasUsed?: bigint
    current?: IsbeProxyConfiguration
}

class PostSwitchCheckError extends Error {}

/**
 * Switches a use case proxy to another registered configuration version through
 * IsbeCutFacet.setIsbeProxyConfiguration, with the checks of
 * docs/deployments/Proof-Upgrade-Procedure.md:
 *
 * before: network (chain id, genesis), the proxy's configuration management, configuration
 * id and version, target registered and not 0, proxy not paused, sender holds
 * CONFIGURATION_MANAGER_ROLE and nobody but it and the configuration management contract
 * does, selector→facet and ERC-165 diff within the policy, simulation and gas estimate;
 *
 * after: event arguments, the proxy's storage, the facet of every selector and the
 * interfaces through the proxy itself, and the members of every watched role.
 *
 * It never grants or revokes a role. With dryRun nothing is sent.
 */
export async function setIsbeProxyConfiguration(
    provider: Provider,
    signatureProvider: ISignatureProvider | undefined,
    options: SetIsbeProxyConfigurationOptions
): Promise<SetIsbeProxyConfigurationResult> {
    const {
        proxy: proxyInput,
        configurationManagement: cmInput,
        version,
        expectedChainId,
        expectedGenesisHash,
        expectedCurrentVersion,
        allowedBusinessIds,
        expectedFacet,
        watchRoles = [],
        init = [],
        data = [],
        allowInit = false,
        dryRun = false,
        simulateFrom,
    } = options

    // Arguments
    if (!isValidBytesAndLength(proxyInput, 20))
        throw new Error(`Invalid proxy address: ${proxyInput}`)
    if (!isValidBytesAndLength(cmInput, 20))
        throw new Error(`Invalid configuration management address: ${cmInput}`)
    if (!isValidBytesAndLength(options.configurationId, 32))
        throw new Error(`Invalid configuration id: ${options.configurationId}`)
    if (
        expectedGenesisHash !== undefined &&
        !isValidBytesAndLength(expectedGenesisHash, 32)
    )
        throw new Error(`Invalid genesis hash: ${expectedGenesisHash}`)
    if (version === 0n)
        throw new Error(
            'Target version 0 would make the proxy follow every future configuration version: pin it to an explicit version'
        )
    if (allowedBusinessIds.length === 0)
        throw new Error(
            'allowedBusinessIds must name the business ids that may change'
        )
    for (const businessId of allowedBusinessIds)
        if (!isValidBytesAndLength(businessId, 32))
            throw new Error(`Invalid business id: ${businessId}`)
    if (
        expectedFacet !== undefined &&
        !isValidBytesAndLength(expectedFacet, 20)
    )
        throw new Error(`Invalid expected facet: ${expectedFacet}`)
    for (const role of watchRoles)
        if (!isValidBytesAndLength(role, 32))
            throw new Error(`Invalid role: ${role}`)
    if (init.length !== data.length)
        throw new Error('init and data must have the same length')
    if (init.length > 0 && !allowInit)
        throw new Error(
            'Init calls run arbitrary code in the proxy: pass allowInit to use them'
        )
    if (simulateFrom !== undefined && !dryRun)
        throw new Error('simulateFrom is only for a dry run')
    if (simulateFrom !== undefined && !isValidBytesAndLength(simulateFrom, 20))
        throw new Error(`Invalid simulateFrom address: ${simulateFrom}`)
    if (!dryRun && !signatureProvider)
        throw new Error('A signature provider is needed to send the switch')

    const proxy = getAddress(proxyInput)
    const configurationManagement = getAddress(cmInput)
    const configurationId = options.configurationId.toLowerCase()
    const target: IsbeProxyConfiguration = {
        configurationManagement,
        configurationId,
        version,
    }

    // Network
    const network = await readNetworkIdentity(provider)
    checkNetworkIdentity(network, expectedChainId, expectedGenesisHash)

    // What the proxy runs now
    const previous = await getIsbeProxyConfiguration(provider, proxy)
    if (previous.configurationManagement !== configurationManagement)
        throw new Error(
            `Proxy ${proxy} uses configuration management ${previous.configurationManagement}, not ${configurationManagement}: this switch only changes the version`
        )
    if (previous.configurationId !== configurationId)
        throw new Error(
            `Proxy ${proxy} runs configuration ${previous.configurationId}, not ${configurationId}: this switch only changes the version`
        )
    if (previous.version !== expectedCurrentVersion)
        throw new Error(
            `Proxy ${proxy} is on version ${previous.version}, expected ${expectedCurrentVersion}`
        )
    if (previous.version === version)
        throw new Error(`Proxy ${proxy} is already on version ${version}`)
    try {
        await checkConfiguration(
            provider,
            configurationManagement,
            configurationId,
            version
        )
    } catch {
        throw new Error(
            `Configuration ${configurationId} v${version} is not registered in ${configurationManagement}`
        )
    }
    if (await isPaused(provider, proxy))
        throw new Error(`Proxy ${proxy} is paused: the switch would revert`)

    // Who sends it, and who else could
    const operator = signatureProvider
        ? getAddress(await signatureProvider.getAddress())
        : getAddress(simulateFrom!)
    const simulatedFrom = simulateFrom ? getAddress(simulateFrom) : operator
    if (
        !(await hasRole(
            provider,
            proxy,
            CONFIGURATION_MANAGER_ROLE,
            simulatedFrom
        ))
    )
        throw new Error(
            `${simulatedFrom} lacks CONFIGURATION_MANAGER_ROLE in ${proxy}: the proxy admin lends it (runbook section 5, R3), or dry-run with simulateFrom ${configurationManagement}`
        )
    const roles = await readRoleMembers(provider, proxy, [
        DEFAULT_ADMIN_ROLE,
        CONFIGURATION_MANAGER_ROLE,
        ...watchRoles,
    ])
    const unexpectedManagers = roles[CONFIGURATION_MANAGER_ROLE]!.filter(
        (m) => m !== configurationManagement && m !== simulatedFrom
    )
    if (unexpectedManagers.length > 0)
        throw new Error(
            `CONFIGURATION_MANAGER_ROLE in ${proxy} is also held by ${unexpectedManagers.join(', ')}: revoke stale grants first (runbook section 5)`
        )

    // What changes
    const cache = new Map<
        string,
        { businessId: string; interfaces: string[] }
    >()
    const [currentRouting, effectiveRouting, targetRouting] = await Promise.all(
        [
            readConfigurationRouting(
                provider,
                configurationManagement,
                configurationId,
                previous.version,
                cache
            ),
            readProxyRouting(provider, proxy, cache),
            readConfigurationRouting(
                provider,
                configurationManagement,
                configurationId,
                version,
                cache
            ),
        ]
    )
    const drift = diffSelectorMaps(
        currentRouting.selectors,
        effectiveRouting.selectors
    )
    if (drift.length > 0)
        throw new Error(
            `Proxy ${proxy} does not route as configuration v${previous.version}:\n  ${drift.join('\n  ')}`
        )
    const interfaceIds = declaredInterfaces(currentRouting, targetRouting)
    const [currentInterfaces, targetInterfaces, proxyInterfaces] =
        await Promise.all([
            readConfigurationInterfaces(
                provider,
                configurationManagement,
                configurationId,
                previous.version,
                interfaceIds
            ),
            readConfigurationInterfaces(
                provider,
                configurationManagement,
                configurationId,
                version,
                interfaceIds
            ),
            readProxyInterfaces(provider, proxy, interfaceIds),
        ])
    const diff = diffRouting(
        currentRouting,
        targetRouting,
        currentInterfaces,
        targetInterfaces
    )
    const violations = checkUpgradePolicy(targetRouting, diff, {
        allowedBusinessIds,
        expectedFacet,
    })
    if (violations.length > 0)
        throw new Error(
            `Switching ${proxy} to v${version} is not allowed:\n  ${violations.join('\n  ')}`
        )

    // Simulation
    const calldata = ISBE_CUT_INTERFACE.encodeFunctionData(
        'setIsbeProxyConfiguration',
        [configurationManagement, configurationId, version, init, data]
    )
    await provider.call({ to: proxy, from: simulatedFrom, data: calldata })
    const gasEstimate = await provider.estimateGas({
        to: proxy,
        from: simulatedFrom,
        data: calldata,
    })
    if (gasEstimate > SET_CONFIGURATION_GAS_LIMIT)
        throw new Error(
            `Gas estimate ${gasEstimate} exceeds the limit ${SET_CONFIGURATION_GAS_LIMIT}`
        )

    const result: SetIsbeProxyConfigurationResult = {
        dryRun,
        network,
        proxy,
        operator,
        simulatedFrom,
        previous,
        target,
        diff,
        targetSelectors: targetRouting.selectors,
        interfaces: proxyInterfaces,
        roles,
        gasEstimate,
        calldata,
    }
    logPlan(result)
    if (dryRun) {
        console.log('🧪 Dry run: nothing sent.')
        return result
    }

    // Send
    const response = await signatureProvider!.sendTransaction({
        to: proxy,
        data: calldata,
        gasLimit: SET_CONFIGURATION_GAS_LIMIT,
    })
    console.log(`📡 Sent ${response.hash}`)
    const receipt = await response.wait()
    if (!receipt || receipt.status !== 1)
        throw new Error(`setIsbeProxyConfiguration reverted: ${response.hash}`)
    result.transactionHash = response.hash
    result.blockNumber = receipt.blockNumber
    result.gasUsed = receipt.gasUsed

    // Verify
    try {
        const events = receipt.logs
            .filter((log) => sameAddress(log.address, proxy))
            .map((log) => ISBE_CUT_INTERFACE.parseLog(log))
            .filter((parsed) => parsed?.name === 'IsbeProxyConfigurationSet')
        if (
            events.length !== 1 ||
            !sameAddress(
                events[0]!.args[0] as string,
                configurationManagement
            ) ||
            (events[0]!.args[1] as string).toLowerCase() !== configurationId ||
            (events[0]!.args[2] as bigint) !== version
        )
            throw new PostSwitchCheckError(
                `IsbeProxyConfigurationSet missing or with other arguments in ${response.hash}`
            )
        const current = await getIsbeProxyConfiguration(provider, proxy)
        result.current = current
        if (
            current.configurationManagement !== configurationManagement ||
            current.configurationId !== configurationId ||
            current.version !== version
        )
            throw new PostSwitchCheckError(
                `Proxy reports ${current.configurationManagement} ${current.configurationId} v${current.version}`
            )
        const routed = diffSelectorMaps(
            targetRouting.selectors,
            (await readProxyRouting(provider, proxy, cache)).selectors
        )
        if (routed.length > 0)
            throw new PostSwitchCheckError(
                `Proxy does not route as v${version}:\n  ${routed.join('\n  ')}`
            )
        const interfacesAfter = await readProxyInterfaces(
            provider,
            proxy,
            interfaceIds
        )
        const changedInterfaces = interfaceIds.filter(
            (i) => interfacesAfter[i] !== proxyInterfaces[i]
        )
        if (changedInterfaces.length > 0)
            throw new PostSwitchCheckError(
                `supportsInterface changed for ${changedInterfaces.join(', ')}`
            )
        const roleChanges = diffRoles(
            roles,
            await readRoleMembers(provider, proxy, Object.keys(roles))
        )
        if (roleChanges.length > 0)
            throw new PostSwitchCheckError(
                `Role members changed:\n  ${roleChanges.join('\n  ')}`
            )
    } catch (error) {
        if (!(error instanceof PostSwitchCheckError)) throw error
        throw new Error(
            `⛔ ${proxy} was switched in ${response.hash} but the check after it failed: ${error.message}\n` +
                `Roll back now, while ${operator} still holds CONFIGURATION_MANAGER_ROLE: ` +
                `setIsbeProxyConfiguration --config-version ${previous.version} --expected-current-version ${version} (runbook 7.1), then revoke the role (R6, R7).`
        )
    }
    console.log(
        `✅ ${proxy} now runs ${configurationId} v${version} (was v${previous.version}), tx ${response.hash}, ${receipt.gasUsed} gas`
    )
    return result
}

function logPlan(r: SetIsbeProxyConfigurationResult): void {
    console.log(
        `🔎 Network ${r.network.chainId}, genesis ${r.network.genesisHash}, block ${r.network.blockNumber}`
    )
    console.log(
        `🔎 ${r.proxy}: ${r.previous.configurationId} v${r.previous.version} → v${r.target.version} (${r.target.configurationManagement})`
    )
    console.log(
        `🔎 Sender ${r.operator}${r.simulatedFrom !== r.operator ? `, simulated as ${r.simulatedFrom}` : ''}; gas estimate ${r.gasEstimate}`
    )
    const moves = new Map<string, string[]>()
    for (const c of r.diff.changed) {
        const key = `${c.from} → ${c.to} (business id ${c.toBusinessId})`
        moves.set(key, [...(moves.get(key) ?? []), c.selector])
    }
    if (moves.size === 0)
        console.log('🔎 No selector changes facet (routing identical).')
    for (const [move, selectors] of moves)
        console.log(`🔎 ${selectors.length} selector(s) ${move}`)
    console.log(
        `🔎 Interfaces unchanged: ${Object.keys(r.interfaces).length}; role members: ${Object.entries(
            r.roles
        )
            .map(([role, m]) => `${role.slice(0, 10)}…=${m.length}`)
            .join(', ')}`
    )
}
