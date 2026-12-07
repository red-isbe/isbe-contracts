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
import {
    prepareRegistryPlan,
    deployDomainsRegistry,
} from '../../scripts/domainsregistry/deployDomainsRegistry'
import { SignatureProviderFactory } from '../deployment/providers/SignatureProviderFactory'

task(
    'deployDomainsRegistry',
    'Deploy a single DomainsRegistry instance (use --dry-run to preview)'
)
    .addOptionalParam(
        'diamond',
        'ISBE diamond address',
        '0x00000000000000000000000000000000000015BE'
    )
    .addOptionalParam(
        'operator',
        'Initial DomainsRegistry operator address (defaults to the network signer)'
    )
    .addOptionalParam(
        'rbacRoles',
        'Additional initial roles (JSON array)',
        [],
        types.json
    )
    .addOptionalParam(
        'rbacMembers',
        'Member lists for additional roles (JSON array)',
        [],
        types.json
    )
    .addFlag('dryRun', 'Show the deployment plan without sending transactions')
    .setAction(async (args, hre) => {
        if (
            [
                'genesis_validation_network_k1',
                'genesis_validation_network_r1',
            ].includes(hre.network.name) &&
            !process.env.ACCOUNTS?.trim()
        ) {
            throw new Error(
                'Missing ACCOUNTS for the genesis validation network. Load the intended signer from the environment or .env; a generated development key cannot be used here.'
            )
        }
        const signing = SignatureProviderFactory.create(hre)
        console.log(
            'DomainsRegistry · ' + (args.dryRun ? 'Dry run' : 'Deployment')
        )
        console.log(
            'Network: ' + hre.network.name + ' (' + signing.getCurveType() + ')'
        )
        console.log('Resolving account: signatureProvider.getAddress()')
        const account = await signing.getAddress()
        const plan = prepareRegistryPlan(
            args.diamond,
            account,
            args.operator,
            args.rbacRoles,
            args.rbacMembers
        )
        console.log('Account: ' + account)
        console.log('Diamond: ' + plan.diamond)
        console.log('1. Implementation: DomainsRegistryFacet · ' + plan.key)
        console.log('2. Configuration: ' + plan.configId)
        console.log(
            '3. Registry proxy: deployUseCase (CREATE), initially active'
        )
        console.log('Operator: ' + plan.members[0][0])
        plan.roles.forEach((role, i) =>
            console.log('Role ' + role + ' → ' + plan.members[i].join(', '))
        )
        if (args.dryRun) {
            console.log('\x1b[31mPreview only. No transactions sent.\x1b[0m')
            return plan
        }
        console.log('Reading artifact: DomainsRegistryFacet')
        const artifact = await hre.artifacts.readArtifact(
            'DomainsRegistryFacet'
        )
        const result = await deployDomainsRegistry(
            plan,
            artifact,
            hre.ethers.provider,
            signing,
            console.log,
            typeof hre.network.config.gasPrice === 'number'
                ? BigInt(hre.network.config.gasPrice)
                : undefined
        )
        console.log('DomainsRegistry · Deployment summary')
        console.table({
            Result: result.reusedProxy
                ? 'Existing proxy verified'
                : 'New proxy deployed and verified',
            'Use-case address (proxy)': result.proxy,
            'Proxy deployed by': result.reusedProxy
                ? 'Previous deployment (original signer not queried)'
                : plan.account,
            'Current signer': plan.account,
            'Registry operator': plan.members[0][0],
            Network: hre.network.name,
            'Signing curve': signing.getCurveType(),
            'ISBE diamond': plan.diamond,
            'Configuration ID': result.configId,
            'Configuration version': result.configVersion,
            'Business ID': plan.key,
            'Business version': result.businessVersion,
            'Facet implementation': result.implementation,
        })
        return result
    })
