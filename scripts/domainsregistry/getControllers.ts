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
import type { Provider } from 'ethers'
import { readRegistry } from './readRegistry'

export async function getControllers(
    contractAddress: string,
    domainId: string,
    page: string,
    pageSize: string,
    rpc: Provider
) {
    const result = await readRegistry(
        contractAddress,
        rpc,
        'getControllers',
        (registry) => registry.getControllers(domainId, page, pageSize)
    )
    const [items, total, howMany, prev, next] = result.value
    return {
        proxy: result.proxy,
        domainId,
        controllers: Array.from(items),
        total,
        howMany,
        prev,
        next,
    }
}
