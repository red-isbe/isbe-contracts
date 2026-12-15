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
import { task, types } from 'hardhat/config'

import { setIsbeProxyConfiguration } from '../../scripts/isbeProxy/isbeProxyConfiguration'
import { SignatureProviderFactory } from '../deployment/providers/SignatureProviderFactory'

/**
 Switches a use case proxy to another configuration version, keeping its address and storage
 (docs/deployments/Proof-Upgrade-Procedure.md). The signer needs CONFIGURATION_MANAGER_ROLE in
 the proxy, which only the factory holds after deployment: a proxy admin grants it first.

 npx hardhat setIsbeProxyConfiguration --network localhost \
  --proxy "0xD44c2BcE325c2165b675E2969c8a1046444b63E4" \
  --factory "0x00000000000000000000000000000000000015BE" \
  --config-id "0xcee7d53a561de6a5a6ff563b9b446fbd1d645a36626446642f77ce9c754656d4" \
  --config-version 2
 */
task(
    'setIsbeProxyConfiguration',
    'Switches a use case proxy to another registered configuration version (IsbeCutFacet)'
)
    .addParam('proxy', 'The use case proxy address')
    .addParam(
        'factory',
        'The configuration management contract (governance diamond)'
    )
    .addParam('configId', 'The configuration ID')
    .addParam(
        'configVersion',
        'The configuration version (0 follows the latest one)',
        undefined,
        types.string
    )
    .addOptionalParam(
        'init',
        'Initialisation addresses, as a JSON array',
        [],
        types.json
    )
    .addOptionalParam(
        'data',
        'Initialisation calldata, as a JSON array',
        [],
        types.json
    )
    .setAction(
        async (
            taskArgs: {
                proxy: string
                factory: string
                configId: string
                configVersion: string
                init: string[]
                data: string[]
            },
            hre
        ) => {
            const signatureProvider = SignatureProviderFactory.create(hre)
            const result = await setIsbeProxyConfiguration(
                hre.ethers.provider,
                signatureProvider,
                taskArgs.proxy,
                taskArgs.factory,
                taskArgs.configId,
                BigInt(taskArgs.configVersion),
                taskArgs.init,
                taskArgs.data
            )
            console.log(
                `✅ ${taskArgs.proxy} now runs ${result.current.configurationId} v${result.current.version} (was v${result.previous.version}), tx ${result.transactionHash}`
            )
            return result
        }
    )
