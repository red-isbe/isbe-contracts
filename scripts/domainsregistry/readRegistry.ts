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
import { getAddress, MaxUint256, ZeroAddress } from 'ethers'
import type { Provider } from 'ethers'
import type { DomainsRegistryFacet } from '../../typechain-types'
import { RegistryOperationError, describeRegistryError } from './errors'

export function registryTimestamp(value: string): bigint {
    if (!/^[0-9]+$/.test(value))
        throw new Error(
            'timestamp must be a nonnegative uint256 decimal string'
        )
    const timestamp = BigInt(value)
    if (timestamp > MaxUint256) throw new Error('timestamp exceeds uint256')
    return timestamp
}

/** Connect only a provider: these queries never require a signer. */
export async function readRegistry<T>(
    contractAddress: string,
    rpc: Provider,
    operation: string,
    query: (registry: DomainsRegistryFacet) => Promise<T>
) {
    const proxy = getAddress(contractAddress)
    if (proxy === ZeroAddress)
        throw new Error('Expected a nonzero proxy address')
    if ((await rpc.getCode(proxy)) === '0x')
        throw new Error(
            `No contract deployed at ${proxy} on the selected network`
        )
    const { DomainsRegistryFacet__factory } =
        await import('../../typechain-types')
    const registry = DomainsRegistryFacet__factory.connect(proxy, rpc)
    try {
        return { proxy, value: await query(registry) }
    } catch (error) {
        throw new RegistryOperationError(
            `DomainsRegistry.${operation} at ${proxy}: read failed.`,
            describeRegistryError(error, registry.interface)
        )
    }
}
