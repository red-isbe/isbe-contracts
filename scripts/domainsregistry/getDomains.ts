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
import { RegistryOperationError, describeRegistryError } from './errors'

function uint256(value: string, name: string): bigint {
    if (!/^[0-9]+$/.test(value))
        throw new Error(`${name} must be a nonnegative uint256 decimal string`)
    const parsed = BigInt(value)
    if (parsed > MaxUint256) throw new Error(`${name} exceeds uint256`)
    return parsed
}

/** Read registered domains in registration order, including inactive domains. */
export async function getDomains(
    contractAddress: string,
    page: string,
    pageSize: string,
    rpc: Provider
) {
    const proxy = getAddress(contractAddress)
    if (proxy === ZeroAddress)
        throw new Error('Expected a nonzero proxy address')
    const pageIndex = uint256(page, 'page')
    if (pageIndex === 0n) throw new Error('page must be at least 1')
    const size = uint256(pageSize, 'pageSize')
    if (size < 1n || size > 100n)
        throw new Error('pageSize must be between 1 and 100')
    if ((await rpc.getCode(proxy)) === '0x')
        throw new Error(
            `No contract deployed at ${proxy} on the selected network`
        )

    const { DomainsRegistryFacet__factory } =
        await import('../../typechain-types')
    const registry = DomainsRegistryFacet__factory.connect(proxy, rpc)
    try {
        const [domains, total, howMany, prev, next] = await registry.getDomains(
            pageIndex,
            size
        )
        return {
            proxy,
            page: pageIndex,
            pageSize: size,
            domains: Array.from(domains),
            total,
            howMany,
            prev,
            next,
        }
    } catch (error) {
        throw new RegistryOperationError(
            `DomainsRegistry.getDomains at ${proxy} (page=${page}, pageSize=${pageSize}): read failed.`,
            describeRegistryError(error, registry.interface)
        )
    }
}
