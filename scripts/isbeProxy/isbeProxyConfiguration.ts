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

/**
 * Switches a use case proxy to another registered configuration version through
 * IsbeCutFacet.setIsbeProxyConfiguration. The sender needs CONFIGURATION_MANAGER_ROLE in
 * that proxy, and the proxy must not be paused. The call is simulated first, so a
 * missing role or an unknown configuration fails before anything is sent.
 */
export async function setIsbeProxyConfiguration(
    provider: Provider,
    signatureProvider: ISignatureProvider,
    proxy: string,
    configurationManagement: string,
    configurationId: string,
    version: bigint,
    init: string[] = [],
    data: string[] = []
): Promise<{
    transactionHash: string
    previous: IsbeProxyConfiguration
    current: IsbeProxyConfiguration
}> {
    if (!isValidBytesAndLength(configurationManagement, 20))
        throw new Error(
            `Invalid configuration management address: ${configurationManagement}`
        )
    if (!isValidBytesAndLength(configurationId, 32))
        throw new Error(`Invalid configuration id: ${configurationId}`)
    if (init.length !== data.length)
        throw new Error('init and data must have the same length')

    const previous = await getIsbeProxyConfiguration(provider, proxy)
    const calldata = ISBE_CUT_INTERFACE.encodeFunctionData(
        'setIsbeProxyConfiguration',
        [configurationManagement, configurationId, version, init, data]
    )
    const from = await signatureProvider.getAddress()
    await provider.call({ to: proxy, from, data: calldata })

    console.log(
        `📡 setIsbeProxyConfiguration on ${proxy}: ${previous.configurationId} v${previous.version} → ${configurationId} v${version} (${signatureProvider.getCurveType()}, from ${from})`
    )
    const response = await signatureProvider.sendTransaction({
        to: proxy,
        data: calldata,
        gasLimit: SET_CONFIGURATION_GAS_LIMIT,
    })
    const receipt = await response.wait()
    if (!receipt || receipt.status !== 1)
        throw new Error(`setIsbeProxyConfiguration reverted: ${response.hash}`)
    const emitted = receipt.logs
        .filter((log) => getAddress(log.address) === getAddress(proxy))
        .map((log) => ISBE_CUT_INTERFACE.parseLog(log))
        .some((parsed) => parsed?.name === 'IsbeProxyConfigurationSet')
    if (!emitted)
        throw new Error(
            `IsbeProxyConfigurationSet not emitted by ${proxy} in ${response.hash}`
        )

    const current = await getIsbeProxyConfiguration(provider, proxy)
    if (
        current.configurationId !== configurationId.toLowerCase() ||
        current.version !== version
    )
        throw new Error(
            `Proxy ${proxy} reports ${current.configurationId} v${current.version} after the switch`
        )
    return { transactionHash: response.hash, previous, current }
}
