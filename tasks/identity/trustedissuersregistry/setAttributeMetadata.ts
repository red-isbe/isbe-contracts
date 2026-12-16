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
import { SignatureProviderFactory } from '../../deployment/providers/SignatureProviderFactory'
import { setAttributeMetadata } from '../../../scripts/identity/trustedissuersregistry/setAttributeMetadata'

/**
 * npx hardhat setAttributeMetadata --network localhost \
 *  --did "0x8c911f4537972e7549dbbd37a96b929a4b480f4fb156fc6344524bdf2ca50aa1" \
 *  --issuer-type 1 \
 *  --revision-id "0x8c911f4537972e7549dbbd37a96b929a4b480f4fb156fc6344524bdf2ca50aa1" \
 *  --tao-did "0x8c911f4537972e7549dbbd37a96b929a4b480f4fb156fc6344524bdf2ca50aa1" \
 *  --domain ISBE-PRE \
 *  --diamond "0x00000000000000000000000000000000000015BE"
 */
task('setAttributeMetadata', 'Sets attribute metadata for a DID')
    .addParam('did', 'The DID identifier (bytes32)')
    .addParam('issuerType', 'The issuer type (number)')
    .addParam('revisionId', 'The revision ID (bytes32)')
    .addParam('taoDid', 'The TAO DID (bytes32)')
    .addParam('attributeIdTao', 'The attribute ID for TAO (bytes32)')
    .addParam(
        'domain',
        'Domain of the accreditation: its name (hashed with keccak256) or the bytes32 hash'
    )
    .addParam('diamond', 'The address of the contract')
    .setAction(async (taskArgs, hre) => {
        const { did, issuerType, revisionId, taoDid, attributeIdTao, diamond } =
            taskArgs
        const domain = /^0x[0-9a-fA-F]{64}$/.test(taskArgs.domain)
            ? taskArgs.domain
            : hre.ethers.id(taskArgs.domain)

        // Validate issuerType against allowed enum values
        const validIssuerTypes = [0, 1, 2, 3, 4] // NONE, ROOT_TAO, TAO, TI, REVOKED
        if (!validIssuerTypes.includes(Number(issuerType))) {
            throw new Error(
                `Invalid issuerType: ${issuerType}. Allowed values are: ${validIssuerTypes.join(', ')}`
            )
        }

        console.log('🔐 Initializing signature provider...')
        const signatureProvider = SignatureProviderFactory.create(hre)

        console.log('📋 Setting attribute metadata with parameters:')
        console.log(`   DID: ${did}`)
        console.log(`   Issuer Type: ${issuerType}`)
        console.log(`   Revision ID: ${revisionId}`)
        console.log(`   TAO DID: ${taoDid}`)
        console.log(`   Attribute ID TAO: ${attributeIdTao}`)
        console.log(`   Domain: ${taskArgs.domain} (${domain})`)
        console.log(`   Proxy address: ${diamond}`)
        console.log(`   Network: ${hre.network.name}`)
        console.log(`   Curve: ${signatureProvider.getCurveType()}`)

        const result = await setAttributeMetadata(
            did,
            issuerType,
            revisionId,
            taoDid,
            attributeIdTao,
            domain,
            diamond,
            signatureProvider
        )

        console.log(`\n✅ Attribute metadata set successfully`)
        console.log(`   did: ${result.did}`)
        console.log(`   issuerType: ${result.issuerType}`)
        console.log(`   Revision ID: ${result.revisionId}`)
        console.log(`   TAO DID: ${result.taoDid}`)
        console.log(`   Attribute ID TAO: ${result.attributeIdTao}`)
        console.log(`   New revision ID: ${result.revisionId}`)
        console.log(`   Root TAO did: ${result.rootTaoDid}`)
        console.log(`   Domain: ${result.domain}`)
    })
