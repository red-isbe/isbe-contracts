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
import { writeFileSync } from 'fs'
import { task, types } from 'hardhat/config'

import { setIsbeProxyConfiguration } from '../../scripts/isbeProxy/isbeProxyConfiguration'
import { SignatureProviderFactory } from '../deployment/providers/SignatureProviderFactory'

/**
 Switches a use case proxy to another configuration version, keeping its address and storage
 (docs/deployments/Proof-Upgrade-Procedure.md). The signer needs CONFIGURATION_MANAGER_ROLE in
 the proxy, which only the factory holds after deployment: the proxy admin lends it first.
 This task never grants or revokes a role.

 Before sending it checks the network, the proxy's current configuration, the target, the
 roles and the selector→facet / ERC-165 diff against --allowed-business-ids and
 --expected-facet; after, it checks the event, the proxy's storage, routing, interfaces and
 role members. --dry-run stops before sending.

 npx hardhat setIsbeProxyConfiguration --network isbe \
  --proxy <use case proxy address> \
  --factory "0x00000000000000000000000000000000000015BE" \
  --config-id "0xcee7d53a561de6a5a6ff563b9b446fbd1d645a36626446642f77ce9c754656d4" \
  --config-version 2 \
  --expected-chain-id <chain id> --expected-genesis-hash "<hash of block 0>" --expected-current-version 1 \
  --allowed-business-ids '["0xb84a16ff9aa61d5a1a2bad20063e6d47a6aee28c520725df3ab67aeae341896e"]' \
  --expected-facet "0x…" --dry-run
 */
task(
    'setIsbeProxyConfiguration',
    'Switches a use case proxy to another registered configuration version (IsbeCutFacet), with upgrade safety checks'
)
    .addParam('proxy', 'The use case proxy address')
    .addParam(
        'factory',
        'The configuration management contract (governance diamond); must be the one the proxy uses'
    )
    .addParam(
        'configId',
        'The configuration ID; must be the one the proxy runs'
    )
    .addParam(
        'configVersion',
        'The target configuration version (not 0)',
        undefined,
        types.string
    )
    .addParam(
        'expectedChainId',
        'Chain id of the intended network',
        undefined,
        types.string
    )
    .addParam(
        'expectedGenesisHash',
        'Hash of block 0 of the intended network (required: environments can share a chain id)'
    )
    .addParam(
        'expectedCurrentVersion',
        'The configuration version the proxy must be on now',
        undefined,
        types.string
    )
    .addParam(
        'allowedBusinessIds',
        'Business ids whose facets may change, as a JSON array; everything else must stay as it is',
        undefined,
        types.json
    )
    .addOptionalParam(
        'expectedFacet',
        'The facet the allowed business id must be served by after the switch'
    )
    .addOptionalParam(
        'watchRoles',
        'Extra roles whose members must not change, as a JSON array',
        [],
        types.json
    )
    .addOptionalParam(
        'init',
        'Initialisation addresses, as a JSON array (needs --allow-init)',
        [],
        types.json
    )
    .addOptionalParam(
        'data',
        'Initialisation calldata, as a JSON array',
        [],
        types.json
    )
    .addFlag(
        'allowInit',
        'Allow init calls (they delegatecall into the proxy; each must be a facet of the target configuration)'
    )
    .addFlag('dryRun', 'Run every check and the simulation; send nothing')
    .addOptionalParam(
        'simulateFrom',
        'Dry run only: simulate as this account (e.g. the factory, which holds CONFIGURATION_MANAGER_ROLE) instead of the signer'
    )
    .addOptionalParam('out', 'Write the plan and result as JSON to this file')
    .setAction(
        async (
            taskArgs: {
                proxy: string
                factory: string
                configId: string
                configVersion: string
                expectedChainId: string
                expectedGenesisHash: string
                expectedCurrentVersion: string
                allowedBusinessIds: string[]
                expectedFacet?: string
                watchRoles: string[]
                init: string[]
                data: string[]
                allowInit: boolean
                dryRun: boolean
                simulateFrom?: string
                out?: string
            },
            hre
        ) => {
            const signatureProvider =
                taskArgs.dryRun && taskArgs.simulateFrom
                    ? undefined
                    : SignatureProviderFactory.create(hre)
            const result = await setIsbeProxyConfiguration(
                hre.ethers.provider,
                signatureProvider,
                {
                    proxy: taskArgs.proxy,
                    configurationManagement: taskArgs.factory,
                    configurationId: taskArgs.configId,
                    version: BigInt(taskArgs.configVersion),
                    expectedChainId: BigInt(taskArgs.expectedChainId),
                    expectedGenesisHash: taskArgs.expectedGenesisHash,
                    expectedCurrentVersion: BigInt(
                        taskArgs.expectedCurrentVersion
                    ),
                    allowedBusinessIds: taskArgs.allowedBusinessIds,
                    expectedFacet: taskArgs.expectedFacet,
                    watchRoles: taskArgs.watchRoles,
                    init: taskArgs.init,
                    data: taskArgs.data,
                    allowInit: taskArgs.allowInit,
                    dryRun: taskArgs.dryRun,
                    simulateFrom: taskArgs.simulateFrom,
                }
            )
            if (taskArgs.out) {
                writeFileSync(
                    taskArgs.out,
                    JSON.stringify(
                        result,
                        (_, v: unknown) =>
                            typeof v === 'bigint' ? v.toString() : v,
                        2
                    ) + '\n'
                )
                console.log(`📝 Written ${taskArgs.out}`)
            }
            return result
        }
    )
