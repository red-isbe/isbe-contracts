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
import { task } from 'hardhat/config'

import {
    getIndexedConfiguration,
    getIsbeProxyConfiguration,
} from '../../scripts/isbeProxy/isbeProxyConfiguration'

/**
 Read-only. Prints the configuration a use case proxy runs on (its own storage) next to the
 one the ProxyFactory indexed when it deployed it, which setIsbeProxyConfiguration does not
 update.

 npx hardhat getIsbeProxyConfiguration --network localhost \
  --proxy "0xD44c2BcE325c2165b675E2969c8a1046444b63E4"
 */
task(
    'getIsbeProxyConfiguration',
    'Shows the configuration a use case proxy runs on and the one the ProxyFactory indexed'
)
    .addParam('proxy', 'The use case proxy address')
    .setAction(async (taskArgs: { proxy: string }, hre) => {
        const provider = hre.ethers.provider
        const actual = await getIsbeProxyConfiguration(provider, taskArgs.proxy)
        const indexed = await getIndexedConfiguration(
            provider,
            actual.configurationManagement,
            taskArgs.proxy
        )
        const stale =
            indexed.configurationId !== actual.configurationId ||
            indexed.version !== actual.version
        console.log(`Proxy:                    ${taskArgs.proxy}`)
        console.log(
            `Configuration management: ${actual.configurationManagement}`
        )
        console.log(`Configuration id:         ${actual.configurationId}`)
        console.log(
            `Version:                  ${actual.version}${actual.version === 0n ? ' (follows the latest)' : ' (pinned)'}`
        )
        console.log(
            `ProxyFactory index:       ${indexed.configurationId} v${indexed.version}${stale ? '  ⚠️ differs: the index is only written at deployment' : ''}`
        )
        return { ...actual, indexed, stale }
    })
