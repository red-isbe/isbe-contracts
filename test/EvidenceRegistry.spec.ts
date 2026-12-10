// SPDX-License-Identifier: Apache-2.0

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
import { expect } from 'chai'
import { config, ethers } from 'hardhat'
import { loadFixture, time } from '@nomicfoundation/hardhat-network-helpers'
import { anyValue } from '@nomicfoundation/hardhat-chai-matchers/withArgs'
import { HDNodeWallet, ZeroAddress, ZeroHash } from 'ethers'
import { deployGovernance } from './fixtures/governance'
import { EllipticType } from './types/identity'
import {
    generateKeyOwnershipProof,
    generateProof,
    isbeDomain,
    proofToDid,
} from './support'
import { CONFIGURATION_ID_ERC20, HASH_TIMESTAMP_ROLE } from '../utils/constants'
import { getEvent } from '../scripts/utils/getEvent'
import {
    AccessControlDidFacet,
    AccessControlFacet,
    EvidenceRegistryFacet,
    IDidRegistry__factory,
    IServiceDidRegistry,
    IServiceDidRegistry__factory,
} from '../typechain-types'

const RESOLVER_KEY = ethers.id('isbe.contracts.evidence.registry.resolver.key')
const CONFIGURATION_ID = ethers.id(
    'isbe.contracts.configuration.evidence.registry.test'
)
/** Enum value of IDiamond.ItemCutAction.Add */
const ITEM_CUT_ACTION_ADD = 0
const NOT_BEFORE = 5n
const NOT_AFTER = NOT_BEFORE + 1_000_000_000_000n
const GATEWAY_LABEL = ethers.id('evidence-gateway')
const V1_RESOLVER_KEY = ethers.id('isbe.contracts.hash.timestamp.resolver.key')
const V1_CONFIGURATION_ID = ethers.id(
    'isbe.contracts.configuration.hash.timestamp.v1.test'
)

function wallet(index: number): HDNodeWallet {
    const { mnemonic } = config.networks.hardhat.accounts as {
        mnemonic: string
    }
    return HDNodeWallet.fromPhrase(
        mnemonic,
        undefined,
        `m/44'/60'/0'/0/${index}`
    ).connect(ethers.provider)
}

interface Entity {
    did: string
    founder: HDNodeWallet
    gateway: HDNodeWallet
    serviceDid: string
}

describe('EvidenceRegistry (evidence attributed to entity DIDs through service DIDs or to accounts holding HASH_TIMESTAMP_ROLE)', () => {
    async function deployFixture() {
        const [admin] = await ethers.getSigners()
        const gov = await deployGovernance(admin!, [], CONFIGURATION_ID_ERC20)
        const factoryAddress = await gov.accessControlGovernance!.getAddress()
        const isbeFactory = await ethers.getContractAt(
            'IIsbeFactory',
            factoryAddress
        )
        const registry = IDidRegistry__factory.connect(factoryAddress, admin!)
        await registry.initializeDiDRegistry(EllipticType.SECP_256_K1)
        await gov.mockTimestamp
            .connect(admin!)
            .setMockedTimestamp(NOT_BEFORE + 1n)

        // The Service DID Registry is cut into 0x15BE as a live upgrade would do.
        const serviceFacet = await (
            await ethers.getContractFactory('ServiceDidRegistryFacet')
        ).deploy()
        await gov.diamondCutAccessControl.connect(admin!).diamondCut(
            [
                {
                    facetAddress: await serviceFacet.getAddress(),
                    action: ITEM_CUT_ACTION_ADD,
                    items: [...(await serviceFacet.selectorsIntrospection())],
                },
            ],
            ZeroAddress,
            '0x'
        )
        const serviceRegistry = IServiceDidRegistry__factory.connect(
            factoryAddress,
            admin!
        )
        await serviceRegistry.initializeServiceDidRegistry()

        /** Registered by the entity itself, with its capabilityInvocation (founder) key. */
        async function registerService(
            founder: HDNodeWallet,
            controllerDid: string,
            gateway: HDNodeWallet,
            expiresAt = 0n,
            document?: string
        ): Promise<string> {
            const asFounder = serviceRegistry.connect(founder)
            const tx =
                document === undefined
                    ? await asFounder.registerServiceDid(
                          controllerDid,
                          gateway.signingKey.publicKey,
                          EllipticType.SECP_256_K1,
                          GATEWAY_LABEL,
                          expiresAt
                      )
                    : await asFounder.registerServiceDidWithDocument(
                          controllerDid,
                          gateway.signingKey.publicKey,
                          EllipticType.SECP_256_K1,
                          GATEWAY_LABEL,
                          expiresAt,
                          document
                      )
            return (await getEvent('ServiceDidRegistered', tx, serviceRegistry))
                .args.serviceDid as string
        }

        // Founders and gateways are hardhat accounts, so they can send transactions.
        async function createEntity(
            founderIndex: number,
            gatewayIndex: number
        ): Promise<Entity> {
            const founder = wallet(founderIndex)
            const gateway = wallet(gatewayIndex)
            const proof = generateProof(founder, registry)
            const did = proofToDid(proof)
            await registry.insertFirstDidDocument(
                did,
                `doc:${did}`,
                ethers.id(`${did}#founder`),
                proof,
                founder.signingKey.publicKey,
                EllipticType.SECP_256_K1,
                NOT_BEFORE,
                NOT_AFTER,
                ''
            )
            // No verification method is added to the entity DID: the gateway is a service.
            const serviceDid = await registerService(founder, did, gateway)
            return { did, founder, gateway, serviceDid }
        }
        const entityA = await createEntity(2, 3)
        const entityB = await createEntity(4, 5)
        // A third entity: like A and B, it holds no role anywhere.
        const entityC = await createEntity(8, 9)

        const FacetFactory = await ethers.getContractFactory(
            'EvidenceRegistryFacet'
        )
        await (
            await isbeFactory.deploy(RESOLVER_KEY, FacetFactory.bytecode)
        ).wait()
        await isbeFactory.setConfiguration(CONFIGURATION_ID, [
            { businessId: RESOLVER_KEY, version: 1 },
        ])
        const tx = await isbeFactory.deployUseCase(
            CONFIGURATION_ID,
            1,
            [],
            false,
            [],
            []
        )
        const { proxy } = (await getEvent('UseCaseDeployed', tx, isbeFactory))
            .args

        const accessControlDid = (
            await ethers.getContractFactory('AccessControlDidFacet')
        )
            .attach(proxy)
            .connect(admin!) as AccessControlDidFacet
        const accessControl = (
            await ethers.getContractFactory('AccessControlFacet')
        )
            .attach(proxy)
            .connect(admin!) as AccessControlFacet
        // The service DID flow needs no role. The account flow needs HASH_TIMESTAMP_ROLE
        // granted to the address in this proxy; these accounts have no DID at all.
        const notaryA = wallet(14)
        const notaryB = wallet(15)
        await accessControl.grantRole(HASH_TIMESTAMP_ROLE, notaryA.address)
        await accessControl.grantRole(HASH_TIMESTAMP_ROLE, notaryB.address)

        return {
            evidence: FacetFactory.attach(proxy) as EvidenceRegistryFacet,
            proxy,
            isbeFactory,
            accessControl,
            notaryA,
            notaryB,
            // ISBE keeps the pauser role irrevocably: it pauses through the factory (spec H24).
            pauseByIsbe: () => isbeFactory.pauseIsbe(proxy),
            accessControlDid,
            gov,
            admin: admin!,
            governanceAddress: factoryAddress,
            serviceRegistry,
            registerService,
            entityA,
            entityB,
            entityC,
        }
    }

    let evidence: EvidenceRegistryFacet
    let pauseByIsbe: () => Promise<unknown>
    let accessControlDid: AccessControlDidFacet
    let accessControl: AccessControlFacet
    let notaryA: HDNodeWallet
    let notaryB: HDNodeWallet
    let serviceRegistry: IServiceDidRegistry
    let registerService: Awaited<
        ReturnType<typeof deployFixture>
    >['registerService']
    let entityA: Entity
    let entityB: Entity
    let entityC: Entity
    let admin:
        | HDNodeWallet
        | Awaited<ReturnType<typeof ethers.getSigners>>[number]
    const HASH = ethers.id('document')
    const STAMPED = ethers.id('stamped document')

    beforeEach(async () => {
        ;({
            evidence,
            pauseByIsbe,
            accessControlDid,
            accessControl,
            notaryA,
            notaryB,
            serviceRegistry,
            registerService,
            entityA,
            entityB,
            entityC,
            admin,
        } = await loadFixture(deployFixture))
    })

    describe('registration', () => {
        it('GIVEN an entity and the key of its active service DID WHEN registering THEN stores the record under the entity DID and emits the event', async () => {
            const tx = await evidence
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            const receipt = (await tx.wait())!
            const block = (await ethers.provider.getBlock(receipt.blockNumber))!

            await expect(tx)
                .to.emit(evidence, 'EvidenceRegistered')
                .withArgs(
                    HASH,
                    entityA.did,
                    entityA.gateway.address,
                    entityA.serviceDid,
                    ZeroHash,
                    receipt.blockNumber,
                    block.timestamp
                )
            expect(await evidence.existsEvidence(HASH, entityA.did)).to.equal(
                true
            )
            expect(
                await evidence.existsEvidence(HASH, entityA.serviceDid)
            ).to.equal(false)
            const record = await evidence.getEvidenceRecord(HASH, entityA.did)
            expect(record.signer).to.equal(entityA.gateway.address)
            expect(record.blockNumber).to.equal(receipt.blockNumber)
            expect(record.timestamp).to.equal(block.timestamp)
            expect(record.parentHash).to.equal(ZeroHash)
        })

        it('GIVEN a registered pair WHEN registering it again THEN does not revert, returns the existing record and emits nothing', async () => {
            await evidence
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            const original = await evidence.getEvidenceRecord(HASH, entityA.did)

            const [did, record, alreadyRegistered] = await evidence
                .connect(entityA.gateway)
                .registerEvidence.staticCall(entityA.serviceDid, HASH, ZeroHash)
            await expect(
                evidence
                    .connect(entityA.gateway)
                    .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            ).not.to.emit(evidence, 'EvidenceRegistered')

            expect(did).to.equal(entityA.did)
            expect(alreadyRegistered).to.equal(true)
            expect(record.blockNumber).to.equal(original.blockNumber)
            expect(
                await evidence.getEvidenceRecord(HASH, entityA.did)
            ).to.deep.equal(original)
        })

        it('GIVEN two services of the same entity WHEN both register the same hash THEN it is one record of the entity (uniqueness per hash and DID)', async () => {
            const secondGateway = wallet(10)
            const secondService = await registerService(
                entityA.founder,
                entityA.did,
                secondGateway
            )
            await evidence
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)

            const [did, , alreadyRegistered] = await evidence
                .connect(secondGateway)
                .registerEvidence.staticCall(secondService, HASH, ZeroHash)

            expect(did).to.equal(entityA.did)
            expect(alreadyRegistered).to.equal(true)
            expect(await evidence.getEvidenceRecordsCount(HASH)).to.equal(1n)
        })

        it('GIVEN two entities WHEN both register the same hash THEN each keeps its own record (uniqueness per hash and DID)', async () => {
            await evidence
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            await evidence
                .connect(entityB.gateway)
                .registerEvidence(entityB.serviceDid, HASH, ZeroHash)

            expect(await evidence.getEvidenceRecordsCount(HASH)).to.equal(2n)
            const [dids, records] = await evidence.getEvidenceRecords(
                HASH,
                0,
                10
            )
            expect(dids).to.deep.equal([entityA.did, entityB.did])
            expect(records.map((record) => record.signer)).to.deep.equal([
                entityA.gateway.address,
                entityB.gateway.address,
            ])
        })

        it('GIVEN several records WHEN paginating getRecords THEN returns each page and an empty page past the end', async () => {
            await evidence
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            await evidence
                .connect(entityB.gateway)
                .registerEvidence(entityB.serviceDid, HASH, ZeroHash)

            expect(
                (await evidence.getEvidenceRecords(HASH, 0, 1))[0]
            ).to.deep.equal([entityA.did])
            expect(
                (await evidence.getEvidenceRecords(HASH, 1, 1))[0]
            ).to.deep.equal([entityB.did])
            expect(
                (await evidence.getEvidenceRecords(HASH, 2, 1))[0]
            ).to.deep.equal([])
        })

        it('GIVEN a registered original WHEN registering the stamped document with it as parent THEN chains both records', async () => {
            await evidence
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)

            await evidence
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, STAMPED, HASH)

            expect(
                (await evidence.getEvidenceRecord(STAMPED, entityA.did))
                    .parentHash
            ).to.equal(HASH)
        })

        it('GIVEN a service DID with a document declaring a serviceEndpoint WHEN registering THEN it works the same as one without document', async () => {
            const gateway = wallet(11)
            const document = JSON.stringify({
                service: [
                    {
                        id: '#evidence',
                        type: 'EvidenceGateway',
                        serviceEndpoint: 'https://gateway.example/evidence',
                    },
                ],
            })
            const serviceDid = await registerService(
                entityA.founder,
                entityA.did,
                gateway,
                0n,
                document
            )
            expect(
                await serviceRegistry.getServiceDocument(serviceDid)
            ).to.equal(document)

            await evidence
                .connect(gateway)
                .registerEvidence(serviceDid, HASH, ZeroHash)

            expect(
                (await evidence.getEvidenceRecord(HASH, entityA.did)).signer
            ).to.equal(gateway.address)
        })
    })

    describe('authorization', () => {
        it('GIVEN a service DID that does not exist WHEN registering THEN reverts', async () => {
            const unknown = ethers.id('unknown service')

            await expect(
                evidence
                    .connect(entityA.gateway)
                    .registerEvidence(unknown, HASH, ZeroHash)
            )
                .to.be.revertedWithCustomError(evidence, 'ServiceDidNotActive')
                .withArgs(unknown)
        })

        it('GIVEN an expired service DID WHEN registering THEN reverts but records signed before remain', async () => {
            const gateway = wallet(12)
            const expiresAt = BigInt(await time.latest()) + 3600n
            const serviceDid = await registerService(
                entityA.founder,
                entityA.did,
                gateway,
                expiresAt
            )
            await evidence
                .connect(gateway)
                .registerEvidence(serviceDid, HASH, ZeroHash)

            await time.increaseTo(expiresAt)

            await expect(
                evidence
                    .connect(gateway)
                    .registerEvidence(serviceDid, STAMPED, ZeroHash)
            )
                .to.be.revertedWithCustomError(evidence, 'ServiceDidNotActive')
                .withArgs(serviceDid)
            expect(await evidence.existsEvidence(HASH, entityA.did)).to.equal(
                true
            )
        })

        it('GIVEN a deactivated service DID WHEN registering THEN reverts but records signed before remain', async () => {
            await evidence
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)

            await serviceRegistry
                .connect(entityA.founder)
                .deactivateServiceDid(entityA.serviceDid)

            await expect(
                evidence
                    .connect(entityA.gateway)
                    .registerEvidence(entityA.serviceDid, STAMPED, ZeroHash)
            )
                .to.be.revertedWithCustomError(evidence, 'ServiceDidNotActive')
                .withArgs(entityA.serviceDid)
            expect(
                (await evidence.getEvidenceRecord(HASH, entityA.did)).signer
            ).to.equal(entityA.gateway.address)
        })

        it('GIVEN the founder key (not the service key) WHEN registering THEN reverts', async () => {
            await expect(
                evidence
                    .connect(entityA.founder)
                    .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            )
                .to.be.revertedWithCustomError(evidence, 'SignerNotServiceKey')
                .withArgs(entityA.serviceDid, entityA.founder.address)
        })

        it('GIVEN the gateway of entity A WHEN registering with the service DID of entity B THEN reverts, so it can never act for another entity', async () => {
            await expect(
                evidence
                    .connect(entityA.gateway)
                    .registerEvidence(entityB.serviceDid, HASH, ZeroHash)
            )
                .to.be.revertedWithCustomError(evidence, 'SignerNotServiceKey')
                .withArgs(entityB.serviceDid, entityA.gateway.address)
            expect(await evidence.existsEvidence(HASH, entityB.did)).to.equal(
                false
            )
        })

        it('GIVEN an address without any identity WHEN registering THEN reverts', async () => {
            const outsider = wallet(6)

            await expect(
                evidence
                    .connect(outsider)
                    .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            )
                .to.be.revertedWithCustomError(evidence, 'SignerNotServiceKey')
                .withArgs(entityA.serviceDid, outsider.address)
        })

        it('GIVEN a rotated service key WHEN registering THEN the old key reverts, the new one registers for the same entity and earlier records keep their signer', async () => {
            await evidence
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            const rotated = wallet(13)

            await serviceRegistry
                .connect(entityA.founder)
                .rotateSigningKey(
                    entityA.serviceDid,
                    rotated.signingKey.publicKey,
                    EllipticType.SECP_256_K1
                )

            await expect(
                evidence
                    .connect(entityA.gateway)
                    .registerEvidence(entityA.serviceDid, STAMPED, ZeroHash)
            )
                .to.be.revertedWithCustomError(evidence, 'SignerNotServiceKey')
                .withArgs(entityA.serviceDid, entityA.gateway.address)
            await evidence
                .connect(rotated)
                .registerEvidence(entityA.serviceDid, STAMPED, HASH)
            expect(
                (await evidence.getEvidenceRecord(STAMPED, entityA.did)).signer
            ).to.equal(rotated.address)
            expect(
                (await evidence.getEvidenceRecord(HASH, entityA.did)).signer
            ).to.equal(entityA.gateway.address)
        })

        it('GIVEN an entity without HASH_TIMESTAMP_ROLE anywhere WHEN its active service registers THEN succeeds (no onboarding role in the DID flow)', async () => {
            expect(
                await accessControlDid.hasRoleForDid(
                    HASH_TIMESTAMP_ROLE,
                    entityC.did
                )
            ).to.equal(false)

            const [did, , alreadyRegistered] = await evidence
                .connect(entityC.gateway)
                .registerEvidence.staticCall(entityC.serviceDid, HASH, ZeroHash)
            await evidence
                .connect(entityC.gateway)
                .registerEvidence(entityC.serviceDid, HASH, ZeroHash)

            expect(did).to.equal(entityC.did)
            expect(alreadyRegistered).to.equal(false)
            expect(await evidence.existsEvidence(HASH, entityC.did)).to.equal(
                true
            )
        })

        it('GIVEN a service key that also holds HASH_TIMESTAMP_ROLE WHEN its service DID is deactivated THEN the DID flow still reverts (the role never rescues it)', async () => {
            await accessControl.grantRole(
                HASH_TIMESTAMP_ROLE,
                entityA.gateway.address
            )
            await serviceRegistry
                .connect(entityA.founder)
                .deactivateServiceDid(entityA.serviceDid)

            await expect(
                evidence
                    .connect(entityA.gateway)
                    .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            )
                .to.be.revertedWithCustomError(evidence, 'ServiceDidNotActive')
                .withArgs(entityA.serviceDid)
            expect(await evidence.existsEvidence(HASH, entityA.did)).to.equal(
                false
            )
        })

        it('GIVEN a valid service DID whose key also holds the role WHEN using both entry points THEN each flow keeps its own record and attribution', async () => {
            await accessControl.grantRole(
                HASH_TIMESTAMP_ROLE,
                entityA.gateway.address
            )

            await evidence
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            await expect(
                evidence
                    .connect(entityA.gateway)
                    .registerEvidenceWithRole(HASH, ZeroHash)
            ).to.emit(evidence, 'EvidenceRegisteredByAccount')

            expect(await evidence.existsEvidence(HASH, entityA.did)).to.equal(
                true
            )
            expect(
                await evidence.existsEvidenceByAccount(
                    HASH,
                    entityA.gateway.address
                )
            ).to.equal(true)
            expect(await evidence.getEvidenceRecordsCount(HASH)).to.equal(1n)
            expect(
                await evidence.getAccountEvidenceRecordsCount(HASH)
            ).to.equal(1n)
        })
    })

    describe('authorization (organisation controlling the service DID)', () => {
        const SERVICE_DID_STORAGE = BigInt(
            '0x7caa54a54901b11933448b340f01805232da273262db5e6eab8d62342d73a5c0'
        )
        const founderVMethod = (entity: Entity) =>
            ethers.id(`${entity.did}#founder`)

        // Each entity manages its own DID document with its founder key
        // (the Service DID Registry and the DID Registry share the governance diamond)
        async function didRegistry() {
            return IDidRegistry__factory.connect(
                await serviceRegistry.getAddress(),
                entityA.founder
            )
        }

        async function expectNotOperative(
            facet: EvidenceRegistryFacet,
            entity: Entity,
            hash: string
        ) {
            await expect(
                facet
                    .connect(entity.gateway)
                    .registerEvidence(entity.serviceDid, hash, ZeroHash)
            )
                .to.be.revertedWithCustomError(
                    facet,
                    'OrganisationNotOperative'
                )
                .withArgs(entity.did)
        }

        it('GIVEN an entity whose capabilityInvocation keys are all revoked WHEN its still active service registers THEN reverts but its earlier records remain readable', async () => {
            await evidence
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            const registry = await didRegistry()

            await registry.revokeVerificationMethod(
                entityA.did,
                founderVMethod(entityA),
                await time.latest()
            )

            expect(
                await serviceRegistry.isServiceDidActive(entityA.serviceDid)
            ).to.equal(true)
            expect(
                await serviceRegistry.serviceDidOf(entityA.gateway.address)
            ).to.equal(ZeroHash)
            await expectNotOperative(evidence, entityA, STAMPED)
            expect(await evidence.existsEvidence(HASH, entityA.did)).to.equal(
                true
            )
            expect(
                (await evidence.getEvidenceRecord(HASH, entityA.did)).signer
            ).to.equal(entityA.gateway.address)
            const [dids] = await evidence.getEvidenceRecords(HASH, 0, 10)
            expect(dids).to.deep.equal([entityA.did])
            // Other entities are not affected
            await evidence
                .connect(entityB.gateway)
                .registerEvidence(entityB.serviceDid, STAMPED, ZeroHash)
        })

        it('GIVEN an entity whose capabilityInvocation keys expire WHEN the expiration is reached THEN its service stops registering, and not before', async () => {
            const registry = await didRegistry()
            const expiresAt = BigInt(await time.latest()) + 3600n
            await registry.expireVerificationMethod(
                entityA.did,
                founderVMethod(entityA),
                expiresAt
            )

            await evidence
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)

            await time.increaseTo(expiresAt)

            await expectNotOperative(evidence, entityA, STAMPED)
            expect(await evidence.existsEvidence(HASH, entityA.did)).to.equal(
                true
            )
        })

        it('GIVEN an entity that still holds one capabilityInvocation in force WHEN another one is revoked THEN its service keeps registering', async () => {
            const registry = await didRegistry()
            const secondKey = ethers.id(`${entityA.did}#second`)
            const secondPublicKey = wallet(18).signingKey.publicKey
            const { chainId } = await ethers.provider.getNetwork()
            await registry.addVerificationMethod(
                entityA.did,
                secondKey,
                secondPublicKey,
                await generateKeyOwnershipProof(
                    wallet(18),
                    entityA.did,
                    secondKey,
                    secondPublicKey,
                    isbeDomain(chainId, await registry.getAddress())
                ),
                EllipticType.SECP_256_K1
            )
            await registry.addVerificationRelationship(
                entityA.did,
                'capabilityInvocation',
                secondKey,
                NOT_BEFORE,
                NOT_AFTER
            )

            await registry.revokeVerificationMethod(
                entityA.did,
                founderVMethod(entityA),
                await time.latest()
            )

            await evidence
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            expect(await evidence.existsEvidence(HASH, entityA.did)).to.equal(
                true
            )
        })

        it('GIVEN an inactive service DID of a non operative entity WHEN registering THEN reports the service DID first', async () => {
            await serviceRegistry
                .connect(entityA.founder)
                .deactivateServiceDid(entityA.serviceDid)
            const registry = await didRegistry()
            await registry.revokeVerificationMethod(
                entityA.did,
                founderVMethod(entityA),
                await time.latest()
            )

            await expect(
                evidence
                    .connect(entityA.gateway)
                    .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            )
                .to.be.revertedWithCustomError(evidence, 'ServiceDidNotActive')
                .withArgs(entityA.serviceDid)
        })

        // The use case resolves the organisation through serviceDidOf(signer), which
        // reads the address index: the backfill must have run before the upgrade.
        it('GIVEN a service DID registered before the address index (not backfilled) WHEN its operative entity registers THEN reverts until the backfill indexes it', async () => {
            const governanceAddress = await serviceRegistry.getAddress()
            const coder = ethers.AbiCoder.defaultAbiCoder()
            // Empty serviceDidsByAddress[gateway] and addressIndexPosition[serviceDid]
            for (const [key, type, field] of [
                [entityA.gateway.address, 'address', 5n],
                [entityA.serviceDid, 'bytes32', 6n],
            ] as const) {
                await ethers.provider.send('hardhat_setStorageAt', [
                    governanceAddress,
                    ethers.keccak256(
                        coder.encode(
                            [type, 'uint256'],
                            [key, SERVICE_DID_STORAGE + field]
                        )
                    ),
                    ZeroHash,
                ])
            }
            expect(
                await serviceRegistry.serviceDidsOf(entityA.gateway.address)
            ).to.deep.equal([])

            await expectNotOperative(evidence, entityA, HASH)

            await serviceRegistry
                .connect(admin)
                .indexServiceDidsByAddress(1, 100)
            await evidence
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            expect(await evidence.existsEvidence(HASH, entityA.did)).to.equal(
                true
            )
        })

        describe('several service DIDs of one entity sharing a wallet', () => {
            /** A second service of entity A, registered after the fixture one, on the same key. */
            async function shareGateway(expiresAt = 0n): Promise<string> {
                return registerService(
                    entityA.founder,
                    entityA.did,
                    entityA.gateway,
                    expiresAt
                )
            }

            it('GIVEN two active services sharing the wallet WHEN each registers THEN both succeed although serviceDidOf returns only the newest', async () => {
                const newer = await shareGateway()
                expect(
                    await serviceRegistry.serviceDidOf(entityA.gateway.address)
                ).to.equal(newer)

                // The given service DID differs from the one serviceDidOf returns.
                await expect(
                    evidence
                        .connect(entityA.gateway)
                        .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
                )
                    .to.emit(evidence, 'EvidenceRegistered')
                    .withArgs(
                        HASH,
                        entityA.did,
                        entityA.gateway.address,
                        entityA.serviceDid,
                        ZeroHash,
                        anyValue,
                        anyValue
                    )
                await evidence
                    .connect(entityA.gateway)
                    .registerEvidence(newer, STAMPED, HASH)
                expect(
                    await evidence.existsEvidence(STAMPED, entityA.did)
                ).to.equal(true)
            })

            it('GIVEN the newest shared service deactivated WHEN registering THEN it reverts and the older one keeps registering', async () => {
                const newer = await shareGateway()
                await serviceRegistry
                    .connect(entityA.founder)
                    .deactivateServiceDid(newer)

                await expect(
                    evidence
                        .connect(entityA.gateway)
                        .registerEvidence(newer, HASH, ZeroHash)
                )
                    .to.be.revertedWithCustomError(
                        evidence,
                        'ServiceDidNotActive'
                    )
                    .withArgs(newer)
                await evidence
                    .connect(entityA.gateway)
                    .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
                expect(
                    await evidence.existsEvidence(HASH, entityA.did)
                ).to.equal(true)
            })

            it('GIVEN an expired service sharing the wallet with an active one WHEN the expired one registers THEN reverts although serviceDidOf still resolves the wallet', async () => {
                const expiresAt = BigInt(await time.latest()) + 3600n
                const expiring = await shareGateway(expiresAt)
                await time.increaseTo(expiresAt)

                expect(
                    await serviceRegistry.serviceDidOf(entityA.gateway.address)
                ).to.equal(entityA.serviceDid)
                await expect(
                    evidence
                        .connect(entityA.gateway)
                        .registerEvidence(expiring, HASH, ZeroHash)
                )
                    .to.be.revertedWithCustomError(
                        evidence,
                        'ServiceDidNotActive'
                    )
                    .withArgs(expiring)
                await evidence
                    .connect(entityA.gateway)
                    .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            })

            it('GIVEN one shared service rotated to another key WHEN registering THEN the wallet keeps working only for the service still on it', async () => {
                const newer = await shareGateway()
                const rotated = wallet(13)
                await serviceRegistry
                    .connect(entityA.founder)
                    .rotateSigningKey(
                        newer,
                        rotated.signingKey.publicKey,
                        EllipticType.SECP_256_K1
                    )

                await expect(
                    evidence
                        .connect(entityA.gateway)
                        .registerEvidence(newer, HASH, ZeroHash)
                )
                    .to.be.revertedWithCustomError(
                        evidence,
                        'SignerNotServiceKey'
                    )
                    .withArgs(newer, entityA.gateway.address)
                await evidence
                    .connect(entityA.gateway)
                    .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
                await evidence
                    .connect(rotated)
                    .registerEvidence(newer, STAMPED, ZeroHash)
            })

            it('GIVEN the entity no longer operative WHEN any of its shared services registers THEN all revert', async () => {
                const newer = await shareGateway()
                await (
                    await didRegistry()
                ).revokeVerificationMethod(
                    entityA.did,
                    founderVMethod(entityA),
                    await time.latest()
                )

                for (const serviceDid of [entityA.serviceDid, newer]) {
                    await expect(
                        evidence
                            .connect(entityA.gateway)
                            .registerEvidence(serviceDid, HASH, ZeroHash)
                    )
                        .to.be.revertedWithCustomError(
                            evidence,
                            'OrganisationNotOperative'
                        )
                        .withArgs(entityA.did)
                }
            })

            // What makes serviceDidOf(signer) prove the controller of the given service
            // DID operative: a wallet never resolves to another organisation.
            it('GIVEN the wallet of entity A WHEN entity B tries to bind it to a service THEN the registry rejects it, even after A deactivates its service', async () => {
                await serviceRegistry
                    .connect(entityA.founder)
                    .deactivateServiceDid(entityA.serviceDid)

                await expect(
                    registerService(
                        entityB.founder,
                        entityB.did,
                        entityA.gateway
                    )
                ).to.be.revertedWithCustomError(
                    serviceRegistry,
                    'SigningKeyAlreadyInUse'
                )
                await expect(
                    serviceRegistry
                        .connect(entityB.founder)
                        .rotateSigningKey(
                            entityB.serviceDid,
                            entityA.gateway.signingKey.publicKey,
                            EllipticType.SECP_256_K1
                        )
                ).to.be.revertedWithCustomError(
                    serviceRegistry,
                    'SigningKeyAlreadyInUse'
                )
            })
        })
    })

    describe('authorization (account holding HASH_TIMESTAMP_ROLE, no DID)', () => {
        it('GIVEN an account with the role and no DID WHEN registering THEN stores the record under the account and emits EvidenceRegisteredByAccount', async () => {
            const [record, alreadyRegistered] = await evidence
                .connect(notaryA)
                .registerEvidenceWithRole.staticCall(HASH, ZeroHash)
            expect(alreadyRegistered).to.equal(false)
            expect(record.signer).to.equal(notaryA.address)

            const tx = await evidence
                .connect(notaryA)
                .registerEvidenceWithRole(HASH, ZeroHash)
            const receipt = (await tx.wait())!
            const block = (await ethers.provider.getBlock(receipt.blockNumber))!

            await expect(tx)
                .to.emit(evidence, 'EvidenceRegisteredByAccount')
                .withArgs(
                    HASH,
                    notaryA.address,
                    ZeroHash,
                    receipt.blockNumber,
                    block.timestamp
                )
            await expect(tx).not.to.emit(evidence, 'EvidenceRegistered')
            expect(
                await evidence.existsEvidenceByAccount(HASH, notaryA.address)
            ).to.equal(true)
            const stored = await evidence.getEvidenceRecordByAccount(
                HASH,
                notaryA.address
            )
            expect(stored.signer).to.equal(notaryA.address)
            expect(stored.blockNumber).to.equal(receipt.blockNumber)
            expect(stored.timestamp).to.equal(block.timestamp)
            expect(stored.parentHash).to.equal(ZeroHash)
            // Never reported as a DID record.
            expect(await evidence.getEvidenceRecordsCount(HASH)).to.equal(0n)
        })

        it('GIVEN an account without the role nor any DID WHEN registering THEN reverts with AccountHasNoRole', async () => {
            const outsider = wallet(6)

            await expect(
                evidence
                    .connect(outsider)
                    .registerEvidenceWithRole(HASH, ZeroHash)
            )
                .to.be.revertedWithCustomError(evidence, 'AccountHasNoRole')
                .withArgs(outsider.address, HASH_TIMESTAMP_ROLE)
        })

        it('GIVEN a registered (hash, account) pair WHEN registering it again THEN returns the original record and emits nothing', async () => {
            await evidence
                .connect(notaryA)
                .registerEvidenceWithRole(HASH, ZeroHash)
            const original = await evidence.getEvidenceRecordByAccount(
                HASH,
                notaryA.address
            )

            const [record, alreadyRegistered] = await evidence
                .connect(notaryA)
                .registerEvidenceWithRole.staticCall(HASH, ZeroHash)
            await expect(
                evidence
                    .connect(notaryA)
                    .registerEvidenceWithRole(HASH, ZeroHash)
            ).not.to.emit(evidence, 'EvidenceRegisteredByAccount')

            expect(alreadyRegistered).to.equal(true)
            expect(record.blockNumber).to.equal(original.blockNumber)
            expect(
                await evidence.getAccountEvidenceRecordsCount(HASH)
            ).to.equal(1n)
        })

        it('GIVEN a revoked role WHEN registering THEN reverts but the records registered before remain', async () => {
            await evidence
                .connect(notaryA)
                .registerEvidenceWithRole(HASH, ZeroHash)

            await accessControl.revokeRole(HASH_TIMESTAMP_ROLE, notaryA.address)

            await expect(
                evidence
                    .connect(notaryA)
                    .registerEvidenceWithRole(STAMPED, ZeroHash)
            )
                .to.be.revertedWithCustomError(evidence, 'AccountHasNoRole')
                .withArgs(notaryA.address, HASH_TIMESTAMP_ROLE)
            expect(
                (
                    await evidence.getEvidenceRecordByAccount(
                        HASH,
                        notaryA.address
                    )
                ).signer
            ).to.equal(notaryA.address)
        })

        it('GIVEN the role granted to an entity DID WHEN a key of that DID uses the account flow THEN reverts (only a role granted to the address counts)', async () => {
            await accessControlDid.grantDidRole(
                HASH_TIMESTAMP_ROLE,
                entityA.did
            )

            await expect(
                evidence
                    .connect(entityA.founder)
                    .registerEvidenceWithRole(HASH, ZeroHash)
            )
                .to.be.revertedWithCustomError(evidence, 'AccountHasNoRole')
                .withArgs(entityA.founder.address, HASH_TIMESTAMP_ROLE)
        })

        it('GIVEN the role granted to an entity DID WHEN it is also granted to a key of that DID THEN the key uses the account flow, and revoking it keeps the DID role', async () => {
            await accessControlDid.grantDidRole(
                HASH_TIMESTAMP_ROLE,
                entityA.did
            )

            await expect(
                accessControl.grantRole(
                    HASH_TIMESTAMP_ROLE,
                    entityA.founder.address
                )
            )
                .to.emit(accessControl, 'RoleGranted')
                .withArgs(
                    HASH_TIMESTAMP_ROLE,
                    entityA.founder.address,
                    anyValue
                )
            await evidence
                .connect(entityA.founder)
                .registerEvidenceWithRole(HASH, ZeroHash)
            expect(
                await evidence.existsEvidenceByAccount(
                    HASH,
                    entityA.founder.address
                )
            ).to.equal(true)
            expect(await evidence.existsEvidence(HASH, entityA.did)).to.equal(
                false
            )

            await accessControl.revokeRole(
                HASH_TIMESTAMP_ROLE,
                entityA.founder.address
            )

            await expect(
                evidence
                    .connect(entityA.founder)
                    .registerEvidenceWithRole(STAMPED, ZeroHash)
            )
                .to.be.revertedWithCustomError(evidence, 'AccountHasNoRole')
                .withArgs(entityA.founder.address, HASH_TIMESTAMP_ROLE)
            expect(
                await accessControlDid.hasRoleForDid(
                    HASH_TIMESTAMP_ROLE,
                    entityA.did
                )
            ).to.equal(true)
            expect(
                await accessControl.hasRole(
                    HASH_TIMESTAMP_ROLE,
                    entityA.founder.address
                )
            ).to.equal(true)
        })

        it('GIVEN the role granted in a HashTimestamp v1 proxy WHEN registering in the evidence registry proxy THEN reverts (roles are per proxy)', async () => {
            const { isbeFactory } = await loadFixture(deployFixture)
            const v1Facet =
                await ethers.getContractFactory('HashTimestampFacet')
            await (
                await isbeFactory.deploy(V1_RESOLVER_KEY, v1Facet.bytecode)
            ).wait()
            await isbeFactory.setConfiguration(V1_CONFIGURATION_ID, [
                { businessId: V1_RESOLVER_KEY, version: 1 },
            ])
            const v1Holder = wallet(16)
            const tx = await isbeFactory.deployUseCase(
                V1_CONFIGURATION_ID,
                1,
                [{ role: HASH_TIMESTAMP_ROLE, members: [v1Holder.address] }],
                false,
                [],
                []
            )
            const { proxy: v1Proxy } = (
                await getEvent('UseCaseDeployed', tx, isbeFactory)
            ).args
            const v1 = v1Facet.attach(v1Proxy).connect(v1Holder) as Awaited<
                ReturnType<typeof v1Facet.deploy>
            >
            await v1.timestampHash(HASH)
            expect(await v1.exists(HASH)).to.equal(true)

            await expect(
                evidence
                    .connect(v1Holder)
                    .registerEvidenceWithRole(HASH, ZeroHash)
            )
                .to.be.revertedWithCustomError(evidence, 'AccountHasNoRole')
                .withArgs(v1Holder.address, HASH_TIMESTAMP_ROLE)
        })
    })

    describe('identities', () => {
        it('GIVEN an entity and two accounts WHEN all register the same hash THEN each keeps its own record and each kind is counted and paginated apart', async () => {
            await evidence
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            await evidence
                .connect(notaryA)
                .registerEvidenceWithRole(HASH, ZeroHash)
            await evidence
                .connect(notaryB)
                .registerEvidenceWithRole(HASH, ZeroHash)

            expect(await evidence.getEvidenceRecordsCount(HASH)).to.equal(1n)
            expect(
                await evidence.getAccountEvidenceRecordsCount(HASH)
            ).to.equal(2n)
            expect(
                (await evidence.getEvidenceRecords(HASH, 0, 10))[0]
            ).to.deep.equal([entityA.did])
            const [accounts, records] =
                await evidence.getAccountEvidenceRecords(HASH, 0, 10)
            expect(accounts).to.deep.equal([notaryA.address, notaryB.address])
            expect(records.map((record) => record.signer)).to.deep.equal([
                notaryA.address,
                notaryB.address,
            ])
            expect(
                (await evidence.getAccountEvidenceRecords(HASH, 0, 1))[0]
            ).to.deep.equal([notaryA.address])
            expect(
                (await evidence.getAccountEvidenceRecords(HASH, 1, 1))[0]
            ).to.deep.equal([notaryB.address])
            expect(
                (await evidence.getAccountEvidenceRecords(HASH, 2, 1))[0]
            ).to.deep.equal([])
        })

        it('GIVEN a DID record and an account record WHEN reading one kind with the other key THEN they never collide', async () => {
            await evidence
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            await evidence
                .connect(notaryA)
                .registerEvidenceWithRole(HASH, ZeroHash)

            // An ISBE DID is 20 bytes left aligned in a bytes32, the same width as an address.
            const didAsAddress = ethers.getAddress(
                ethers.dataSlice(entityA.did, 0, 20)
            )
            expect(
                await evidence.existsEvidenceByAccount(HASH, didAsAddress)
            ).to.equal(false)
            for (const accountAsDid of [
                ethers.zeroPadBytes(notaryA.address, 32),
                ethers.zeroPadValue(notaryA.address, 32),
            ]) {
                expect(
                    await evidence.existsEvidence(HASH, accountAsDid)
                ).to.equal(false)
            }
        })
    })

    describe('validation', () => {
        it('GIVEN a zero hash WHEN registering THEN reverts', async () => {
            await expect(
                evidence
                    .connect(entityA.gateway)
                    .registerEvidence(entityA.serviceDid, ZeroHash, ZeroHash)
            ).to.be.revertedWithCustomError(evidence, 'EmptyBytes32')
        })

        it('GIVEN a parent never registered WHEN registering a child THEN reverts', async () => {
            await expect(
                evidence
                    .connect(entityA.gateway)
                    .registerEvidence(entityA.serviceDid, STAMPED, HASH)
            )
                .to.be.revertedWithCustomError(evidence, 'ParentNotRegistered')
                .withArgs(HASH, entityA.did)
        })

        it('GIVEN a parent registered by another entity WHEN registering a child THEN reverts', async () => {
            await evidence
                .connect(entityB.gateway)
                .registerEvidence(entityB.serviceDid, HASH, ZeroHash)

            await expect(
                evidence
                    .connect(entityA.gateway)
                    .registerEvidence(entityA.serviceDid, STAMPED, HASH)
            )
                .to.be.revertedWithCustomError(evidence, 'ParentNotRegistered')
                .withArgs(HASH, entityA.did)
        })

        it('GIVEN an account WHEN registering a child of its own record THEN chains both records', async () => {
            await evidence
                .connect(notaryA)
                .registerEvidenceWithRole(HASH, ZeroHash)

            await expect(
                evidence
                    .connect(notaryA)
                    .registerEvidenceWithRole(STAMPED, HASH)
            )
                .to.emit(evidence, 'EvidenceRegisteredByAccount')
                .withArgs(STAMPED, notaryA.address, HASH, anyValue, anyValue)
            expect(
                (
                    await evidence.getEvidenceRecordByAccount(
                        STAMPED,
                        notaryA.address
                    )
                ).parentHash
            ).to.equal(HASH)
        })

        it('GIVEN a parent registered by another account or by an entity WHEN an account registers a child THEN reverts', async () => {
            await evidence
                .connect(notaryB)
                .registerEvidenceWithRole(HASH, ZeroHash)
            await evidence
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)

            await expect(
                evidence
                    .connect(notaryA)
                    .registerEvidenceWithRole(STAMPED, HASH)
            )
                .to.be.revertedWithCustomError(
                    evidence,
                    'ParentNotRegisteredByAccount'
                )
                .withArgs(HASH, notaryA.address)
        })

        it('GIVEN a parent registered by an account WHEN an entity registers a child THEN reverts, even if its service key is that account', async () => {
            await accessControl.grantRole(
                HASH_TIMESTAMP_ROLE,
                entityA.gateway.address
            )
            await evidence
                .connect(entityA.gateway)
                .registerEvidenceWithRole(HASH, ZeroHash)

            await expect(
                evidence
                    .connect(entityA.gateway)
                    .registerEvidence(entityA.serviceDid, STAMPED, HASH)
            )
                .to.be.revertedWithCustomError(evidence, 'ParentNotRegistered')
                .withArgs(HASH, entityA.did)
        })

        it('GIVEN a zero hash WHEN an account registers THEN reverts', async () => {
            await expect(
                evidence
                    .connect(notaryA)
                    .registerEvidenceWithRole(ZeroHash, ZeroHash)
            ).to.be.revertedWithCustomError(evidence, 'EmptyBytes32')
        })

        it('GIVEN a use case paused by ISBE WHEN registering through either flow THEN reverts and reads still work', async () => {
            await evidence
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            await evidence
                .connect(notaryA)
                .registerEvidenceWithRole(HASH, ZeroHash)

            await pauseByIsbe()

            await expect(
                evidence
                    .connect(entityA.gateway)
                    .registerEvidence(entityA.serviceDid, STAMPED, ZeroHash)
            ).to.be.revertedWithCustomError(evidence, 'IsPaused')
            await expect(
                evidence
                    .connect(notaryA)
                    .registerEvidenceWithRole(STAMPED, ZeroHash)
            ).to.be.revertedWithCustomError(evidence, 'IsPaused')
            expect(await evidence.existsEvidence(HASH, entityA.did)).to.equal(
                true
            )
            expect(
                await evidence.existsEvidenceByAccount(HASH, notaryA.address)
            ).to.equal(true)
        })
    })

    describe('core diamond (not a use case)', () => {
        // Cut into the governance diamond itself: there is no factory behind it, so the
        // service DID resolves against the local Service DID Registry storage.
        async function deployOnGovernanceFixture() {
            const fixture = await deployFixture()
            const { gov, admin, governanceAddress } = fixture
            const facet = await (
                await ethers.getContractFactory('EvidenceRegistryFacet')
            ).deploy()
            await gov.diamondCutAccessControl.connect(admin).diamondCut(
                [
                    {
                        facetAddress: await facet.getAddress(),
                        action: ITEM_CUT_ACTION_ADD,
                        items: [...(await facet.selectorsIntrospection())],
                    },
                ],
                ZeroAddress,
                '0x'
            )
            const accessControlGovernance = (
                await ethers.getContractFactory('AccessControlFacet')
            )
                .attach(governanceAddress)
                .connect(admin) as AccessControlFacet
            const governanceNotary = wallet(17)
            await accessControlGovernance.grantRole(
                HASH_TIMESTAMP_ROLE,
                governanceNotary.address
            )
            return {
                governanceNotary,
                ...fixture,
                evidenceOnGovernance: facet.attach(
                    governanceAddress
                ) as EvidenceRegistryFacet,
            }
        }

        it('GIVEN the facet on the governance diamond WHEN the service key registers THEN stores the record and rejects other keys and inactive services', async () => {
            const { evidenceOnGovernance, entityA, entityB } =
                await loadFixture(deployOnGovernanceFixture)

            await evidenceOnGovernance
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)

            expect(
                await evidenceOnGovernance.existsEvidence(HASH, entityA.did)
            ).to.equal(true)
            await expect(
                evidenceOnGovernance
                    .connect(entityA.founder)
                    .registerEvidence(entityA.serviceDid, STAMPED, ZeroHash)
            )
                .to.be.revertedWithCustomError(
                    evidenceOnGovernance,
                    'SignerNotServiceKey'
                )
                .withArgs(entityA.serviceDid, entityA.founder.address)
            await expect(
                evidenceOnGovernance
                    .connect(entityA.gateway)
                    .registerEvidence(ethers.id('unknown'), STAMPED, ZeroHash)
            ).to.be.revertedWithCustomError(
                evidenceOnGovernance,
                'ServiceDidNotActive'
            )
            // No role is needed in the DID flow, on the core diamond either.
            await evidenceOnGovernance
                .connect(entityB.gateway)
                .registerEvidence(entityB.serviceDid, HASH, ZeroHash)
            expect(
                await evidenceOnGovernance.existsEvidence(HASH, entityB.did)
            ).to.equal(true)
        })

        it('GIVEN the facet on the governance diamond WHEN the entity is no longer operative THEN its service is rejected there too', async () => {
            const {
                evidenceOnGovernance,
                entityA,
                entityB,
                governanceAddress,
            } = await loadFixture(deployOnGovernanceFixture)
            await evidenceOnGovernance
                .connect(entityA.gateway)
                .registerEvidence(entityA.serviceDid, HASH, ZeroHash)

            await IDidRegistry__factory.connect(
                governanceAddress,
                entityA.founder
            ).revokeVerificationMethod(
                entityA.did,
                ethers.id(`${entityA.did}#founder`),
                await time.latest()
            )

            await expect(
                evidenceOnGovernance
                    .connect(entityA.gateway)
                    .registerEvidence(entityA.serviceDid, STAMPED, ZeroHash)
            )
                .to.be.revertedWithCustomError(
                    evidenceOnGovernance,
                    'OrganisationNotOperative'
                )
                .withArgs(entityA.did)
            expect(
                await evidenceOnGovernance.existsEvidence(HASH, entityA.did)
            ).to.equal(true)
            await evidenceOnGovernance
                .connect(entityB.gateway)
                .registerEvidence(entityB.serviceDid, STAMPED, ZeroHash)
        })

        it('GIVEN the facet on the governance diamond WHEN accounts use the role flow THEN only the role granted on that diamond counts', async () => {
            const { evidenceOnGovernance, governanceNotary, notaryA } =
                await loadFixture(deployOnGovernanceFixture)

            await evidenceOnGovernance
                .connect(governanceNotary)
                .registerEvidenceWithRole(HASH, ZeroHash)

            expect(
                await evidenceOnGovernance.existsEvidenceByAccount(
                    HASH,
                    governanceNotary.address
                )
            ).to.equal(true)
            // notaryA holds the role on the use case proxy, not on the governance diamond.
            await expect(
                evidenceOnGovernance
                    .connect(notaryA)
                    .registerEvidenceWithRole(HASH, ZeroHash)
            )
                .to.be.revertedWithCustomError(
                    evidenceOnGovernance,
                    'AccountHasNoRole'
                )
                .withArgs(notaryA.address, HASH_TIMESTAMP_ROLE)
        })
    })

    describe('introspection', () => {
        it('GIVEN the facet WHEN introspecting THEN exposes its business id and its ten selectors', async () => {
            const facet = await (
                await ethers.getContractFactory('EvidenceRegistryFacet')
            ).deploy()

            expect(await facet.businessIdIntrospection()).to.equal(RESOLVER_KEY)
            const selectors = [...(await facet.selectorsIntrospection())].sort()
            const expected = [
                'registerEvidence',
                'existsEvidence',
                'getEvidenceRecord',
                'getEvidenceRecordsCount',
                'getEvidenceRecords',
                'registerEvidenceWithRole',
                'existsEvidenceByAccount',
                'getEvidenceRecordByAccount',
                'getAccountEvidenceRecordsCount',
                'getAccountEvidenceRecords',
            ]
                .map((name) => facet.interface.getFunction(name)!.selector)
                .sort()
            expect(selectors).to.deep.equal(expected)
            expect(await facet.interfacesIntrospection()).to.have.length(1)
        })
    })

    describe('gas', () => {
        it('GIVEN an entity and an account with the role WHEN registering originals, a chained stamped hash and a duplicate THEN reports gas used', async () => {
            const original = await (
                await evidence
                    .connect(entityA.gateway)
                    .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            ).wait()
            const stamped = await (
                await evidence
                    .connect(entityA.gateway)
                    .registerEvidence(entityA.serviceDid, STAMPED, HASH)
            ).wait()
            const duplicate = await (
                await evidence
                    .connect(entityA.gateway)
                    .registerEvidence(entityA.serviceDid, HASH, ZeroHash)
            ).wait()

            const byAccount = await (
                await evidence
                    .connect(notaryA)
                    .registerEvidenceWithRole(HASH, ZeroHash)
            ).wait()

            console.table({
                original: { gasUsed: original!.gasUsed },
                'original (account with role)': { gasUsed: byAccount!.gasUsed },
                'stamped (with parentHash)': { gasUsed: stamped!.gasUsed },
                'duplicate (returns existing)': { gasUsed: duplicate!.gasUsed },
            })
            expect(duplicate!.gasUsed).to.be.lessThan(original!.gasUsed)
        })
    })
})
