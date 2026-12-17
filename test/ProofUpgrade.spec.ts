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
import hre, { config, ethers } from 'hardhat'
import { loadFixture } from '@nomicfoundation/hardhat-network-helpers'
import { mkdtempSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
    AbiCoder,
    HDNodeWallet,
    Interface,
    ZeroAddress,
    ZeroHash,
    getAddress,
    id,
    keccak256,
    toBeHex,
} from 'ethers'
import { deployGovernance } from './fixtures/governance'
import { EllipticType } from './types/identity'
import { generateProof, proofToDid } from './support'
import {
    CONFIGURATION_ID_ERC20,
    CONFIGURATION_MANAGER_ROLE,
    DEFAULT_ADMIN_ROLE,
    HASH_TIMESTAMP_ROLE,
    PROOF_RESOLVER_KEY,
} from '../utils/constants'
import { CONFIGURATION_IDS } from '../tasks/deployment/constants/configurationIds'
import {
    BASE_RESOLVER_KEYS,
    UTILITY_RESOLVER_KEYS,
} from '../tasks/deployment/constants/resolverKeys'
import { getEvent } from '../scripts/utils/getEvent'
import legacyFacet from './fixtures/legacy/EvidenceRegistryFacet.json'
import {
    AccessControlFacet,
    IDidRegistry__factory,
    IIsbeFactory,
    IServiceDidRegistry__factory,
    IsbeCutFacet,
    IsbeLoupeFacet,
    ProofFacet,
} from '../typechain-types'

/**
 * ISBEMAIN-282: EvidenceRegistry was renamed to Proof without changing what is deployed.
 * The original facet below is the frozen EvidenceRegistryFacet (test/fixtures/legacy),
 * deployed byte for byte as version 1 of the business id; the proxy is then upgraded in
 * place to ProofFacet through IsbeCutFacet.setIsbeProxyConfiguration, the procedure in
 * docs/deployments/Proof-Upgrade-Procedure.md.
 */

// Identifiers Proof keeps from EvidenceRegistry (docs/adrs/ADR_014-Proof-Rename.md).
const BUSINESS_ID = id('isbe.contracts.evidence.registry.resolver.key')
const CONFIGURATION_ID = id('isbe.contracts.configuration.evidence.registry')
const STORAGE_POSITION = BigInt(id('isbe.contracts.evidence.registry.storage'))
const INTERFACE_ID = '0xd46be940'
const ISBE_PROXY_STORAGE_POSITION = BigInt(
    id('isbe.contracts.isbe.proxy.storage')
)
const SELECTOR_NAMES = [
    'registerEvidence',
    'registerEvidenceWithRole',
    'existsEvidence',
    'getEvidenceRecord',
    'getEvidenceRecordsCount',
    'getEvidenceRecords',
    'existsEvidenceByAccount',
    'getEvidenceRecordByAccount',
    'getAccountEvidenceRecordsCount',
    'getAccountEvidenceRecords',
]

/** Enum value of IDiamond.ItemCutAction.Add */
const ITEM_CUT_ACTION_ADD = 0
const NOT_BEFORE = 5n
const NOT_AFTER = NOT_BEFORE + 1_000_000_000_000n
const GATEWAY_LABEL = id('proof-gateway')

const ORIGINAL = id('original document')
const STAMPED = id('stamped document')
const AFTER_UPGRADE = id('document registered after the upgrade')
const AFTER_ROLLBACK = id('document registered after the rollback')

const coder = AbiCoder.defaultAbiCoder()
const UINT48 = (1n << 48n) - 1n
const UINT160 = (1n << 160n) - 1n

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
    gateway: HDNodeWallet
    serviceDid: string
}

interface PlainRecord {
    signer: string
    blockNumber: bigint
    timestamp: bigint
    parentHash: string
}

function plain(record: {
    signer: string
    blockNumber: bigint
    timestamp: bigint
    parentHash: string
}): PlainRecord {
    return {
        signer: record.signer,
        blockNumber: record.blockNumber,
        timestamp: record.timestamp,
        parentHash: record.parentHash,
    }
}

/** keccak256(abi.encode(key, slot)): the slot of `key` in a mapping stored at `slot`. */
function mappingSlot(
    keyType: 'bytes32' | 'address',
    key: string,
    slot: bigint
): bigint {
    return BigInt(keccak256(coder.encode([keyType, 'uint256'], [key, slot])))
}

/**
 * Reads an EvidenceRecord straight from the proxy storage, with the layout of
 * ProofStorage at keccak256('isbe.contracts.evidence.registry.storage'):
 * records (+0), didsByHash (+1), accountRecords (+2), accountsByHash (+3). The record
 * packs signer, blockNumber and timestamp in one slot and parentHash in the next.
 */
async function rawRecord(
    proxy: string,
    field: 0n | 2n,
    hash: string,
    owner: string
): Promise<PlainRecord> {
    const slot = mappingSlot(
        field === 0n ? 'bytes32' : 'address',
        owner,
        mappingSlot('bytes32', hash, STORAGE_POSITION + field)
    )
    const packed = BigInt(await ethers.provider.getStorage(proxy, slot))
    return {
        signer: getAddress(toBeHex(packed & UINT160, 20)),
        blockNumber: (packed >> 160n) & UINT48,
        timestamp: packed >> 208n,
        parentHash: await ethers.provider.getStorage(proxy, slot + 1n),
    }
}

async function rawLength(
    proxy: string,
    field: 1n | 3n,
    hash: string
): Promise<bigint> {
    return BigInt(
        await ethers.provider.getStorage(
            proxy,
            mappingSlot('bytes32', hash, STORAGE_POSITION + field)
        )
    )
}

/** The configuration the proxy itself runs on (IsbeProxyStorage), not the factory index. */
async function proxyConfiguration(proxy: string): Promise<[string, bigint]> {
    return [
        await ethers.provider.getStorage(proxy, ISBE_PROXY_STORAGE_POSITION),
        BigInt(
            await ethers.provider.getStorage(
                proxy,
                ISBE_PROXY_STORAGE_POSITION + 1n
            )
        ),
    ]
}

describe('Proof upgrade from the original EvidenceRegistryFacet (ISBEMAIN-282)', () => {
    async function deployOriginalFixture() {
        const [admin] = await ethers.getSigners()
        const gov = await deployGovernance(admin!, [], CONFIGURATION_ID_ERC20)
        const factoryAddress = await gov.accessControlGovernance.getAddress()
        const isbeFactory = (await ethers.getContractAt(
            'IIsbeFactory',
            factoryAddress
        )) as unknown as IIsbeFactory
        const registry = IDidRegistry__factory.connect(factoryAddress, admin!)
        await registry.initializeDiDRegistry(EllipticType.SECP_256_K1)
        await gov.mockTimestamp
            .connect(admin!)
            .setMockedTimestamp(NOT_BEFORE + 1n)

        // The Service DID Registry is cut into 0x15BE as on the live networks.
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
                id(`${did}#founder`),
                proof,
                founder.signingKey.publicKey,
                EllipticType.SECP_256_K1,
                NOT_BEFORE,
                NOT_AFTER,
                ''
            )
            const tx = await serviceRegistry
                .connect(founder)
                .registerServiceDid(
                    did,
                    gateway.signingKey.publicKey,
                    EllipticType.SECP_256_K1,
                    GATEWAY_LABEL,
                    0n
                )
            const serviceDid = (
                await getEvent('ServiceDidRegistered', tx, serviceRegistry)
            ).args.serviceDid as string
            return { did, gateway, serviceDid }
        }
        const entityA = await createEntity(2, 3)
        const entityB = await createEntity(4, 5)
        const entityC = await createEntity(8, 9)

        // Version 1 of the business id: the original facet, byte for byte as released.
        await (
            await isbeFactory.deploy(BUSINESS_ID, legacyFacet.bytecode)
        ).wait()
        const [originalFacet] =
            await isbeFactory.getBusinessLogicVersions(BUSINESS_ID)
        await (
            await isbeFactory.setConfiguration(CONFIGURATION_ID, [
                { businessId: BUSINESS_ID, version: 1 },
            ])
        ).wait()
        // Pinned to configuration version 1, as deployAllClean and deployProofForEntity do.
        const deployTx = await isbeFactory.deployUseCase(
            CONFIGURATION_ID,
            1,
            [],
            false,
            [],
            []
        )
        const proxy = (await getEvent('UseCaseDeployed', deployTx, isbeFactory))
            .args.proxy as string
        // A second proxy on version 0 ("latest"), to show how it differs from a pinned one.
        const floatingTx = await isbeFactory.deployUseCase(
            CONFIGURATION_ID,
            0,
            [],
            false,
            [],
            []
        )
        const floatingProxy = (
            await getEvent('UseCaseDeployed', floatingTx, isbeFactory)
        ).args.proxy as string

        const accessControl = (
            await ethers.getContractAt('AccessControlFacet', proxy)
        ).connect(admin!) as unknown as AccessControlFacet
        const isbeCut = (
            await ethers.getContractAt('IsbeCutFacet', proxy)
        ).connect(admin!) as unknown as IsbeCutFacet
        const loupe = (await ethers.getContractAt(
            'IsbeLoupeFacet',
            proxy
        )) as unknown as IsbeLoupeFacet
        // The ABI is the original one: the rename changes no signature.
        const evidence = (await ethers.getContractAt(
            'ProofFacet',
            proxy
        )) as unknown as ProofFacet

        const notaryA = wallet(14)
        const notaryB = wallet(15)
        await accessControl.grantRole(HASH_TIMESTAMP_ROLE, notaryA.address)
        await accessControl.grantRole(HASH_TIMESTAMP_ROLE, notaryB.address)

        // History written by the original facet: both flows, a chained record each.
        await evidence
            .connect(entityA.gateway)
            .registerEvidence(entityA.serviceDid, ORIGINAL, ZeroHash)
        await evidence
            .connect(entityA.gateway)
            .registerEvidence(entityA.serviceDid, STAMPED, ORIGINAL)
        await evidence
            .connect(entityB.gateway)
            .registerEvidence(entityB.serviceDid, ORIGINAL, ZeroHash)
        await evidence
            .connect(notaryA)
            .registerEvidenceWithRole(ORIGINAL, ZeroHash)
        await evidence
            .connect(notaryA)
            .registerEvidenceWithRole(STAMPED, ORIGINAL)
        await evidence
            .connect(notaryB)
            .registerEvidenceWithRole(ORIGINAL, ZeroHash)
        const historyBlock = await ethers.provider.getBlockNumber()

        return {
            admin: admin!,
            gov,
            factoryAddress,
            isbeFactory,
            originalFacet,
            proxy,
            floatingProxy,
            accessControl,
            isbeCut,
            loupe,
            evidence,
            entityA,
            entityB,
            entityC,
            notaryA,
            notaryB,
            historyBlock,
        }
    }

    type Fixture = Awaited<ReturnType<typeof deployOriginalFixture>>

    /** Steps 1 and 2 of the procedure: no proxy is touched yet. */
    async function stageProof(f: Fixture) {
        const { bytecode } = await ethers.getContractFactory('ProofFacet')
        const deployTx = await f.isbeFactory.deploy(BUSINESS_ID, bytecode)
        const deployed = (await getEvent('Deployed', deployTx, f.isbeFactory))
            .args
        const configTx = await f.isbeFactory.setConfiguration(
            CONFIGURATION_ID,
            [{ businessId: BUSINESS_ID, version: deployed.version }]
        )
        const configured = (
            await getEvent('ConfigurationSet', configTx, f.isbeFactory)
        ).args
        return {
            proofFacet: deployed.businessAddress as string,
            businessVersion: deployed.version as bigint,
            configurationVersion: configured.version as bigint,
        }
    }

    /** Step 3: the proxy admin lends itself CONFIGURATION_MANAGER_ROLE for one call. */
    async function switchConfiguration(f: Fixture, version: bigint) {
        await f.accessControl.grantRole(CONFIGURATION_MANAGER_ROLE, f.admin)
        const tx = await f.isbeCut.setIsbeProxyConfiguration(
            f.factoryAddress,
            CONFIGURATION_ID,
            version,
            [],
            []
        )
        await f.accessControl.revokeRole(CONFIGURATION_MANAGER_ROLE, f.admin)
        return tx
    }

    async function roleMembers(f: Fixture) {
        const members = async (role: string) => [
            ...(await f.accessControl.getRoleMembers(role, 0, 10)),
        ]
        return {
            admins: await members(DEFAULT_ADMIN_ROLE),
            configurationManagers: await members(CONFIGURATION_MANAGER_ROLE),
            notaries: await members(HASH_TIMESTAMP_ROLE),
        }
    }

    async function governanceFacets(f: Fixture) {
        return (await f.gov.diamondLoupe.facets()).map((facet) => ({
            facetAddress: facet.facetAddress,
            selectors: [...facet.functionSelectors],
        }))
    }

    /** The original fixture upgraded to ProofFacet, with what was readable just before. */
    async function deployUpgradedFixture() {
        const f = await deployOriginalFixture()
        const before = {
            code: await ethers.provider.getCode(f.proxy),
            configuration: await proxyConfiguration(f.proxy),
            facets: await facetOfEverySelector(f.loupe),
            history: await readHistory(f),
            members: await roleMembers(f),
            governanceFacets: await governanceFacets(f),
        }
        const staged = await stageProof(f)
        const switchTx = await switchConfiguration(
            f,
            staged.configurationVersion
        )
        return { ...f, ...staged, switchTx, before }
    }

    async function facetOfEverySelector(loupe: IsbeLoupeFacet) {
        const iface = (await ethers.getContractFactory('ProofFacet')).interface
        return Promise.all(
            SELECTOR_NAMES.map((name) =>
                loupe.facetAddress(iface.getFunction(name)!.selector)
            )
        )
    }

    /** Everything a reader can get for the given hashes and identities. */
    async function readAll(
        evidence: ProofFacet,
        hashes: string[],
        dids: string[],
        accounts: string[]
    ) {
        const out = []
        for (const hash of hashes) {
            const [pageDids, pageDidRecords] =
                await evidence.getEvidenceRecords(hash, 0, 100)
            const [pageAccounts, pageAccountRecords] =
                await evidence.getAccountEvidenceRecords(hash, 0, 100)
            out.push({
                hash,
                didCount: await evidence.getEvidenceRecordsCount(hash),
                dids: [...pageDids],
                didRecords: [...pageDidRecords].map(plain),
                accountCount:
                    await evidence.getAccountEvidenceRecordsCount(hash),
                accounts: [...pageAccounts],
                accountRecords: [...pageAccountRecords].map(plain),
                byDid: await Promise.all(
                    dids.map(async (did) => ({
                        exists: await evidence.existsEvidence(hash, did),
                        record: plain(
                            await evidence.getEvidenceRecord(hash, did)
                        ),
                    }))
                ),
                byAccount: await Promise.all(
                    accounts.map(async (account) => ({
                        exists: await evidence.existsEvidenceByAccount(
                            hash,
                            account
                        ),
                        record: plain(
                            await evidence.getEvidenceRecordByAccount(
                                hash,
                                account
                            )
                        ),
                    }))
                ),
            })
        }
        return out
    }

    function readHistory(f: Fixture) {
        return readAll(
            f.evidence,
            [ORIGINAL, STAMPED],
            [f.entityA.did, f.entityB.did, f.entityC.did],
            [f.notaryA.address, f.notaryB.address]
        )
    }

    describe('identifiers kept from EvidenceRegistry', () => {
        it('GIVEN the renamed constants WHEN comparing them with the EvidenceRegistry preimages THEN business id, configuration id and role are unchanged', () => {
            expect(PROOF_RESOLVER_KEY).to.equal(BUSINESS_ID)
            expect(UTILITY_RESOLVER_KEYS.PROOF).to.equal(BUSINESS_ID)
            expect(CONFIGURATION_IDS.PROOF).to.equal(CONFIGURATION_ID)
            expect(HASH_TIMESTAMP_ROLE).to.equal(
                id('isbe.contracts.role.hash.timestamp')
            )
            expect(keccak256(legacyFacet.deployedBytecode)).to.equal(
                legacyFacet.deployedBytecodeHash
            )
        })

        it('GIVEN the original ABI and the ProofFacet ABI WHEN comparing them THEN every function, event and error keeps its signature, selector and topic', async () => {
            const original = new Interface(legacyFacet.abi)
            const proof = (await ethers.getContractFactory('ProofFacet'))
                .interface
            const entries = (iface: Interface) => {
                const out: string[] = []
                iface.forEachFunction((f) =>
                    out.push(
                        `function ${f.format('full')} ${f.selector} ${f.stateMutability}`
                    )
                )
                iface.forEachEvent((e) =>
                    out.push(`event ${e.format('full')} ${e.topicHash}`)
                )
                iface.forEachError((e) =>
                    out.push(`error ${e.format('full')} ${e.selector}`)
                )
                return out.sort()
            }

            expect(entries(proof)).to.deep.equal(entries(original))
            const xor = SELECTOR_NAMES.map((name) =>
                BigInt(proof.getFunction(name)!.selector)
            ).reduce((a, b) => a ^ b, 0n)
            expect(toBeHex(xor, 4)).to.equal(INTERFACE_ID)
        })

        it('GIVEN both facets deployed WHEN introspecting them THEN they report the same business id, selectors and interface id', async () => {
            const { originalFacet } = await loadFixture(deployOriginalFixture)
            const proofFacet = await (
                await ethers.getContractFactory('ProofFacet')
            ).deploy()
            const original = proofFacet.attach(originalFacet) as ProofFacet

            for (const facet of [original, proofFacet]) {
                expect(await facet.businessIdIntrospection()).to.equal(
                    BUSINESS_ID
                )
                expect([
                    ...(await facet.interfacesIntrospection()),
                ]).to.deep.equal([INTERFACE_ID])
            }
            expect(
                [...(await proofFacet.selectorsIntrospection())].sort()
            ).to.deep.equal(
                [...(await original.selectorsIntrospection())].sort()
            )
            expect(
                keccak256(await ethers.provider.getCode(originalFacet))
            ).to.equal(legacyFacet.deployedBytecodeHash)
        })
    })

    describe('upgrade in place', () => {
        it('GIVEN a proxy on the original facet WHEN upgraded THEN keeps its address and code and routes every selector to ProofFacet', async () => {
            const f = await loadFixture(deployUpgradedFixture)
            expect(f.before.facets).to.deep.equal(
                SELECTOR_NAMES.map(() => f.originalFacet)
            )
            expect(f.before.configuration).to.deep.equal([CONFIGURATION_ID, 1n])

            await expect(f.switchTx)
                .to.emit(f.isbeCut, 'IsbeProxyConfigurationSet')
                .withArgs(
                    f.factoryAddress,
                    CONFIGURATION_ID,
                    f.configurationVersion,
                    [],
                    []
                )
            expect(await ethers.provider.getCode(f.proxy)).to.equal(
                f.before.code
            )
            expect(f.businessVersion).to.equal(2n)
            expect(f.configurationVersion).to.equal(2n)
            expect(await proxyConfiguration(f.proxy)).to.deep.equal([
                CONFIGURATION_ID,
                2n,
            ])
            expect(await facetOfEverySelector(f.loupe)).to.deep.equal(
                SELECTOR_NAMES.map(() => f.proofFacet)
            )
            expect(await f.loupe.facetAddresses()).to.include(f.proofFacet)
            expect(await f.loupe.facetAddresses()).to.not.include(
                f.originalFacet
            )
            expect(await f.loupe.supportsInterface(INTERFACE_ID)).to.equal(true)
        })

        it('GIVEN the governance diamond WHEN the use case is upgraded THEN none of its facets changes', async () => {
            const f = await loadFixture(deployUpgradedFixture)

            expect(await governanceFacets(f)).to.deep.equal(
                f.before.governanceFacets
            )
        })

        it('GIVEN records written by the original facet WHEN upgraded THEN every record, count and page reads the same', async () => {
            const f = await loadFixture(deployUpgradedFixture)

            expect(await readHistory(f)).to.deep.equal(f.before.history)
            expect(await f.evidence.getEvidenceRecordsCount(ORIGINAL)).to.equal(
                2n
            )
            expect(
                await f.evidence.getAccountEvidenceRecordsCount(ORIGINAL)
            ).to.equal(2n)
            const stamped = await f.evidence.getEvidenceRecord(
                STAMPED,
                f.entityA.did
            )
            expect(stamped.parentHash).to.equal(ORIGINAL)
            expect(stamped.signer).to.equal(f.entityA.gateway.address)
        })

        it('GIVEN records written by the original facet WHEN reading the storage slot keccak256("isbe.contracts.evidence.registry.storage") THEN ProofFacet returns exactly what is stored there, before and after its own writes', async () => {
            const f = await loadFixture(deployUpgradedFixture)

            for (const did of [f.entityA.did, f.entityB.did]) {
                expect(
                    await rawRecord(f.proxy, 0n, ORIGINAL, did)
                ).to.deep.equal(
                    plain(await f.evidence.getEvidenceRecord(ORIGINAL, did))
                )
            }
            for (const account of [f.notaryA.address, f.notaryB.address]) {
                expect(
                    await rawRecord(f.proxy, 2n, ORIGINAL, account)
                ).to.deep.equal(
                    plain(
                        await f.evidence.getEvidenceRecordByAccount(
                            ORIGINAL,
                            account
                        )
                    )
                )
            }
            expect(await rawLength(f.proxy, 1n, ORIGINAL)).to.equal(2n)
            expect(await rawLength(f.proxy, 3n, ORIGINAL)).to.equal(2n)

            await f.evidence
                .connect(f.entityC.gateway)
                .registerEvidence(f.entityC.serviceDid, ORIGINAL, ZeroHash)
            await f.evidence
                .connect(f.notaryB)
                .registerEvidenceWithRole(STAMPED, ORIGINAL)

            expect(
                await rawRecord(f.proxy, 0n, ORIGINAL, f.entityC.did)
            ).to.deep.equal(
                plain(
                    await f.evidence.getEvidenceRecord(ORIGINAL, f.entityC.did)
                )
            )
            expect(
                (await rawRecord(f.proxy, 2n, STAMPED, f.notaryB.address))
                    .parentHash
            ).to.equal(ORIGINAL)
            expect(await rawLength(f.proxy, 1n, ORIGINAL)).to.equal(3n)
            expect(await rawLength(f.proxy, 3n, STAMPED)).to.equal(2n)
        })

        it('GIVEN events emitted by the original facet WHEN filtering them with the Proof ABI THEN both eras share the topic and decode alike', async () => {
            const f = await loadFixture(deployUpgradedFixture)
            const original = new Interface(legacyFacet.abi)
            for (const name of [
                'EvidenceRegistered',
                'EvidenceRegisteredByAccount',
            ] as const) {
                expect(f.evidence.interface.getEvent(name)!.topicHash).to.equal(
                    original.getEvent(name)!.topicHash
                )
            }

            await f.evidence
                .connect(f.entityC.gateway)
                .registerEvidence(f.entityC.serviceDid, ORIGINAL, ZeroHash)

            const logs = await f.evidence.queryFilter(
                f.evidence.filters.EvidenceRegistered(ORIGINAL)
            )
            expect(logs.map((log) => log.args.did)).to.deep.equal([
                f.entityA.did,
                f.entityB.did,
                f.entityC.did,
            ])
            expect(
                logs.map((log) => log.blockNumber <= f.historyBlock)
            ).to.deep.equal([true, true, false])
            const accountLogs = await f.evidence.queryFilter(
                f.evidence.filters.EvidenceRegisteredByAccount(),
                0,
                f.historyBlock
            )
            expect(accountLogs.map((log) => log.args.account)).to.deep.equal([
                f.notaryA.address,
                f.notaryA.address,
                f.notaryB.address,
            ])
        })
    })

    describe('registration after the upgrade', () => {
        it('GIVEN the active service DID of an entity WHEN registering THEN stores the record under the entity DID and emits EvidenceRegistered', async () => {
            const f = await loadFixture(deployUpgradedFixture)

            const tx = await f.evidence
                .connect(f.entityA.gateway)
                .registerEvidence(f.entityA.serviceDid, AFTER_UPGRADE, ZeroHash)
            const receipt = (await tx.wait())!
            const block = (await ethers.provider.getBlock(receipt.blockNumber))!

            await expect(tx)
                .to.emit(f.evidence, 'EvidenceRegistered')
                .withArgs(
                    AFTER_UPGRADE,
                    f.entityA.did,
                    f.entityA.gateway.address,
                    f.entityA.serviceDid,
                    ZeroHash,
                    receipt.blockNumber,
                    block.timestamp
                )
            expect(
                await f.evidence.existsEvidence(AFTER_UPGRADE, f.entityA.did)
            ).to.equal(true)
        })

        it('GIVEN an account granted HASH_TIMESTAMP_ROLE before the upgrade WHEN registering THEN stores the record under the account and emits EvidenceRegisteredByAccount', async () => {
            const f = await loadFixture(deployUpgradedFixture)

            const tx = await f.evidence
                .connect(f.notaryA)
                .registerEvidenceWithRole(AFTER_UPGRADE, ZeroHash)
            const receipt = (await tx.wait())!
            const block = (await ethers.provider.getBlock(receipt.blockNumber))!

            await expect(tx)
                .to.emit(f.evidence, 'EvidenceRegisteredByAccount')
                .withArgs(
                    AFTER_UPGRADE,
                    f.notaryA.address,
                    ZeroHash,
                    receipt.blockNumber,
                    block.timestamp
                )
            expect(
                await f.evidence.existsEvidenceByAccount(
                    AFTER_UPGRADE,
                    f.notaryA.address
                )
            ).to.equal(true)
        })

        it('GIVEN pairs registered before the upgrade WHEN registering them again THEN returns the original records and emits nothing', async () => {
            const f = await loadFixture(deployUpgradedFixture)
            const originalDid = await f.evidence.getEvidenceRecord(
                ORIGINAL,
                f.entityA.did
            )
            const originalAccount = await f.evidence.getEvidenceRecordByAccount(
                ORIGINAL,
                f.notaryA.address
            )

            const [did, record, alreadyRegistered] = await f.evidence
                .connect(f.entityA.gateway)
                .registerEvidence.staticCall(
                    f.entityA.serviceDid,
                    ORIGINAL,
                    ZeroHash
                )
            expect(did).to.equal(f.entityA.did)
            expect(alreadyRegistered).to.equal(true)
            expect(plain(record)).to.deep.equal(plain(originalDid))
            await expect(
                f.evidence
                    .connect(f.entityA.gateway)
                    .registerEvidence(f.entityA.serviceDid, ORIGINAL, ZeroHash)
            ).not.to.emit(f.evidence, 'EvidenceRegistered')

            const [accountRecord, accountDuplicate] = await f.evidence
                .connect(f.notaryA)
                .registerEvidenceWithRole.staticCall(ORIGINAL, ZeroHash)
            expect(accountDuplicate).to.equal(true)
            expect(plain(accountRecord)).to.deep.equal(plain(originalAccount))
            await expect(
                f.evidence
                    .connect(f.notaryA)
                    .registerEvidenceWithRole(ORIGINAL, ZeroHash)
            ).not.to.emit(f.evidence, 'EvidenceRegisteredByAccount')

            expect(await f.evidence.getEvidenceRecordsCount(ORIGINAL)).to.equal(
                2n
            )
            expect(
                await f.evidence.getAccountEvidenceRecordsCount(ORIGINAL)
            ).to.equal(2n)
        })

        it('GIVEN parents registered before the upgrade WHEN chaining a child to them THEN accepts the same identity and rejects any other', async () => {
            const f = await loadFixture(deployUpgradedFixture)

            await f.evidence
                .connect(f.entityB.gateway)
                .registerEvidence(f.entityB.serviceDid, AFTER_UPGRADE, ORIGINAL)
            await f.evidence
                .connect(f.notaryB)
                .registerEvidenceWithRole(AFTER_UPGRADE, ORIGINAL)
            expect(
                (
                    await f.evidence.getEvidenceRecord(
                        AFTER_UPGRADE,
                        f.entityB.did
                    )
                ).parentHash
            ).to.equal(ORIGINAL)
            expect(
                (
                    await f.evidence.getEvidenceRecordByAccount(
                        AFTER_UPGRADE,
                        f.notaryB.address
                    )
                ).parentHash
            ).to.equal(ORIGINAL)

            // STAMPED was registered before the upgrade by entity A and notary A only.
            await expect(
                f.evidence
                    .connect(f.entityB.gateway)
                    .registerEvidence(
                        f.entityB.serviceDid,
                        AFTER_ROLLBACK,
                        STAMPED
                    )
            )
                .to.be.revertedWithCustomError(
                    f.evidence,
                    'ParentNotRegistered'
                )
                .withArgs(STAMPED, f.entityB.did)
            await expect(
                f.evidence
                    .connect(f.notaryB)
                    .registerEvidenceWithRole(AFTER_ROLLBACK, STAMPED)
            )
                .to.be.revertedWithCustomError(
                    f.evidence,
                    'ParentNotRegisteredByAccount'
                )
                .withArgs(STAMPED, f.notaryB.address)
        })

        it('GIVEN records from before and after the upgrade WHEN paginating THEN pages follow registration order across the upgrade', async () => {
            const f = await loadFixture(deployUpgradedFixture)
            const notaryC = wallet(16)
            await f.accessControl.grantRole(
                HASH_TIMESTAMP_ROLE,
                notaryC.address
            )
            await f.evidence
                .connect(f.entityC.gateway)
                .registerEvidence(f.entityC.serviceDid, ORIGINAL, ZeroHash)
            await f.evidence
                .connect(notaryC)
                .registerEvidenceWithRole(ORIGINAL, ZeroHash)

            const didPage = async (index: number) => [
                ...(await f.evidence.getEvidenceRecords(ORIGINAL, index, 2))[0],
            ]
            const accountPage = async (index: number) => [
                ...(
                    await f.evidence.getAccountEvidenceRecords(
                        ORIGINAL,
                        index,
                        2
                    )
                )[0],
            ]
            expect(await f.evidence.getEvidenceRecordsCount(ORIGINAL)).to.equal(
                3n
            )
            expect(await didPage(0)).to.deep.equal([
                f.entityA.did,
                f.entityB.did,
            ])
            expect(await didPage(1)).to.deep.equal([f.entityC.did])
            expect(await didPage(2)).to.deep.equal([])
            expect(
                await f.evidence.getAccountEvidenceRecordsCount(ORIGINAL)
            ).to.equal(3n)
            expect(await accountPage(0)).to.deep.equal([
                f.notaryA.address,
                f.notaryB.address,
            ])
            expect(await accountPage(1)).to.deep.equal([notaryC.address])
            expect(await accountPage(2)).to.deep.equal([])

            const [, records] = await f.evidence.getEvidenceRecords(
                ORIGINAL,
                0,
                3
            )
            expect(records[0]!.blockNumber).to.be.lessThanOrEqual(
                BigInt(f.historyBlock)
            )
            expect(records[2]!.blockNumber).to.be.greaterThan(
                BigInt(f.historyBlock)
            )
        })
    })

    describe('permissions across the upgrade', () => {
        it('GIVEN the roles of the proxy WHEN upgraded THEN every member is kept and only the factory holds CONFIGURATION_MANAGER_ROLE again', async () => {
            const f = await loadFixture(deployUpgradedFixture)

            expect(f.before.members.admins).to.have.members([
                f.admin.address,
                f.factoryAddress,
            ])
            expect(f.before.members.configurationManagers).to.deep.equal([
                f.factoryAddress,
            ])
            expect(f.before.members.notaries).to.deep.equal([
                f.notaryA.address,
                f.notaryB.address,
            ])
            expect(await roleMembers(f)).to.deep.equal(f.before.members)
        })

        it('GIVEN an account without CONFIGURATION_MANAGER_ROLE WHEN switching the configuration THEN reverts, also for the proxy admin until it is granted', async () => {
            const f = await loadFixture(deployOriginalFixture)
            const { configurationVersion } = await stageProof(f)

            for (const account of [f.admin, f.notaryA]) {
                await expect(
                    f.isbeCut
                        .connect(account)
                        .setIsbeProxyConfiguration(
                            f.factoryAddress,
                            CONFIGURATION_ID,
                            configurationVersion,
                            [],
                            []
                        )
                )
                    .to.be.revertedWithCustomError(
                        f.accessControl,
                        'AccountHasNoRole'
                    )
                    .withArgs(account.address, CONFIGURATION_MANAGER_ROLE)
            }
            expect(await facetOfEverySelector(f.loupe)).to.deep.equal(
                SELECTOR_NAMES.map(() => f.originalFacet)
            )
        })

        it('GIVEN a proxy paused by ISBE WHEN switching the configuration THEN reverts IsPaused, so the switch is done unpaused', async () => {
            const f = await loadFixture(deployOriginalFixture)
            const { configurationVersion } = await stageProof(f)
            await f.accessControl.grantRole(CONFIGURATION_MANAGER_ROLE, f.admin)
            await f.isbeFactory.pauseIsbe(f.proxy)

            // Role changes are blocked while paused too: grant, switch and revoke unpaused.
            await expect(
                f.accessControl.revokeRole(CONFIGURATION_MANAGER_ROLE, f.admin)
            ).to.be.revertedWithCustomError(f.evidence, 'IsPaused')
            await expect(
                f.isbeCut.setIsbeProxyConfiguration(
                    f.factoryAddress,
                    CONFIGURATION_ID,
                    configurationVersion,
                    [],
                    []
                )
            ).to.be.revertedWithCustomError(f.evidence, 'IsPaused')
        })

        it('GIVEN the upgraded proxy WHEN accounts and services without authorisation register THEN they are still rejected, and role changes apply at once', async () => {
            const f = await loadFixture(deployUpgradedFixture)
            const outsider = wallet(6)

            await expect(
                f.evidence
                    .connect(outsider)
                    .registerEvidenceWithRole(AFTER_UPGRADE, ZeroHash)
            )
                .to.be.revertedWithCustomError(f.evidence, 'AccountHasNoRole')
                .withArgs(outsider.address, HASH_TIMESTAMP_ROLE)
            await expect(
                f.evidence
                    .connect(f.entityB.gateway)
                    .registerEvidence(
                        f.entityA.serviceDid,
                        AFTER_UPGRADE,
                        ZeroHash
                    )
            )
                .to.be.revertedWithCustomError(
                    f.evidence,
                    'SignerNotServiceKey'
                )
                .withArgs(f.entityA.serviceDid, f.entityB.gateway.address)

            await f.accessControl.revokeRole(
                HASH_TIMESTAMP_ROLE,
                f.notaryB.address
            )
            await expect(
                f.evidence
                    .connect(f.notaryB)
                    .registerEvidenceWithRole(AFTER_UPGRADE, ZeroHash)
            ).to.be.revertedWithCustomError(f.evidence, 'AccountHasNoRole')
            expect(
                await f.evidence.existsEvidenceByAccount(
                    ORIGINAL,
                    f.notaryB.address
                )
            ).to.equal(true)

            await f.isbeFactory.pauseIsbe(f.proxy)
            await expect(
                f.evidence
                    .connect(f.entityA.gateway)
                    .registerEvidence(
                        f.entityA.serviceDid,
                        AFTER_UPGRADE,
                        ZeroHash
                    )
            ).to.be.revertedWithCustomError(f.evidence, 'IsPaused')
            expect(
                await f.evidence.existsEvidence(ORIGINAL, f.entityA.did)
            ).to.equal(true)
        })
    })

    describe('rollback', () => {
        it('GIVEN an upgraded proxy with records written by ProofFacet WHEN switched back to configuration version 1 THEN the original facet serves every record and keeps registering', async () => {
            const f = await loadFixture(deployUpgradedFixture)
            await f.evidence
                .connect(f.entityC.gateway)
                .registerEvidence(f.entityC.serviceDid, ORIGINAL, ZeroHash)
            await f.evidence
                .connect(f.notaryA)
                .registerEvidenceWithRole(AFTER_UPGRADE, ZeroHash)
            const hashes = [ORIGINAL, STAMPED, AFTER_UPGRADE]
            const dids = [f.entityA.did, f.entityB.did, f.entityC.did]
            const accounts = [f.notaryA.address, f.notaryB.address]
            const beforeRollback = await readAll(
                f.evidence,
                hashes,
                dids,
                accounts
            )

            // Configuration version 1 is still registered: nothing is deployed to roll back.
            await switchConfiguration(f, 1n)

            expect(await proxyConfiguration(f.proxy)).to.deep.equal([
                CONFIGURATION_ID,
                1n,
            ])
            expect(await facetOfEverySelector(f.loupe)).to.deep.equal(
                SELECTOR_NAMES.map(() => f.originalFacet)
            )
            expect(
                await readAll(f.evidence, hashes, dids, accounts)
            ).to.deep.equal(beforeRollback)
            const [, , duplicate] = await f.evidence
                .connect(f.entityC.gateway)
                .registerEvidence.staticCall(
                    f.entityC.serviceDid,
                    ORIGINAL,
                    ZeroHash
                )
            expect(duplicate).to.equal(true)
            await expect(
                f.evidence
                    .connect(f.entityB.gateway)
                    .registerEvidence(
                        f.entityB.serviceDid,
                        AFTER_ROLLBACK,
                        ORIGINAL
                    )
            ).to.emit(f.evidence, 'EvidenceRegistered')

            // ... and forward again, with the record the original facet just wrote.
            await switchConfiguration(f, f.configurationVersion)

            expect(await facetOfEverySelector(f.loupe)).to.deep.equal(
                SELECTOR_NAMES.map(() => f.proofFacet)
            )
            expect(
                await f.evidence.existsEvidence(AFTER_ROLLBACK, f.entityB.did)
            ).to.equal(true)
            expect(
                (await readAll(f.evidence, hashes, dids, accounts)).slice(0, 3)
            ).to.deep.equal(beforeRollback)
        })
    })

    describe('configuration versions and the ProxyFactory index', () => {
        it('GIVEN a proxy pinned to version 1 WHEN the Proof configuration is registered THEN it keeps the original facet until its configuration is switched', async () => {
            const f = await loadFixture(deployOriginalFixture)

            await stageProof(f)

            expect(await facetOfEverySelector(f.loupe)).to.deep.equal(
                SELECTOR_NAMES.map(() => f.originalFacet)
            )
            expect(await proxyConfiguration(f.proxy)).to.deep.equal([
                CONFIGURATION_ID,
                1n,
            ])
        })

        it('GIVEN a proxy deployed on version 0 WHEN the Proof configuration is registered THEN it follows at once, without setIsbeProxyConfiguration', async () => {
            const f = await loadFixture(deployOriginalFixture)
            const floating = (await ethers.getContractAt(
                'IsbeLoupeFacet',
                f.floatingProxy
            )) as unknown as IsbeLoupeFacet
            expect(await facetOfEverySelector(floating)).to.deep.equal(
                SELECTOR_NAMES.map(() => f.originalFacet)
            )

            const { proofFacet } = await stageProof(f)

            expect(await facetOfEverySelector(floating)).to.deep.equal(
                SELECTOR_NAMES.map(() => proofFacet)
            )
            expect(await proxyConfiguration(f.floatingProxy)).to.deep.equal([
                CONFIGURATION_ID,
                0n,
            ])
        })

        it('GIVEN a configuration registered with business version 0 WHEN a newer business logic is deployed THEN its proxies keep the facet resolved at registration', async () => {
            const f = await loadFixture(deployOriginalFixture)
            const latestConfigurationId = id(
                'isbe.contracts.configuration.proof.latest.test'
            )
            await f.isbeFactory.setConfiguration(latestConfigurationId, [
                { businessId: BUSINESS_ID, version: 0 },
            ])
            const tx = await f.isbeFactory.deployUseCase(
                latestConfigurationId,
                1,
                [],
                false,
                [],
                []
            )
            const proxy = (await getEvent('UseCaseDeployed', tx, f.isbeFactory))
                .args.proxy as string
            const loupe = (await ethers.getContractAt(
                'IsbeLoupeFacet',
                proxy
            )) as unknown as IsbeLoupeFacet

            const { bytecode } = await ethers.getContractFactory('ProofFacet')
            await f.isbeFactory.deploy(BUSINESS_ID, bytecode)

            expect(
                [
                    ...(await f.isbeFactory.getConfiguration(
                        latestConfigurationId,
                        1
                    )),
                ].map((data) => [data.businessId, data.version])
            ).to.deep.include([BUSINESS_ID, 0n])
            expect(await facetOfEverySelector(loupe)).to.deep.equal(
                SELECTOR_NAMES.map(() => f.originalFacet)
            )
        })

        it('GIVEN a newer version of a built-in proxy facet WHEN the Proof configuration is registered THEN it is added at that version and the switch upgrades it too', async () => {
            const f = await loadFixture(deployOriginalFixture)
            const paused = id('paused()').slice(0, 10)
            const originalPause = await f.loupe.facetAddress(paused)
            const { bytecode } =
                await ethers.getContractFactory('ISBEPauseFacet')
            const newerPause = (
                await getEvent(
                    'Deployed',
                    await f.isbeFactory.deploy(
                        BASE_RESOLVER_KEYS.PAUSE!,
                        bytecode
                    ),
                    f.isbeFactory
                )
            ).args.businessAddress as string

            // setConfiguration adds pause, access control, access control DID, cut and loupe
            // itself, each at its latest business version: only Proof is passed.
            const { proofFacet, configurationVersion } = await stageProof(f)
            const facetsOf = async (version: bigint) =>
                new Set(
                    await f.isbeFactory.facetAddresses(
                        CONFIGURATION_ID,
                        version
                    )
                )
            const previous = await facetsOf(1n)
            const next = await facetsOf(configurationVersion)
            expect([...next].filter((a) => !previous.has(a))).to.have.members([
                proofFacet,
                newerPause,
            ])
            expect(await f.loupe.facetAddress(paused)).to.equal(originalPause)

            await switchConfiguration(f, configurationVersion)

            expect(await f.loupe.facetAddress(paused)).to.equal(newerPause)
        })

        it('GIVEN a proxy upgraded through setIsbeProxyConfiguration WHEN reading the ProxyFactory index THEN it still reports the version the proxy was deployed with', async () => {
            const f = await loadFixture(deployUpgradedFixture)

            // The proxy storage is the source of truth; the index is written once, at deployment.
            expect(await proxyConfiguration(f.proxy)).to.deep.equal([
                CONFIGURATION_ID,
                2n,
            ])
            expect([
                ...(await f.isbeFactory.getConfigurationByProxy(f.proxy)),
            ]).to.deep.equal([CONFIGURATION_ID, 1n])
            expect([
                ...(await f.isbeFactory.getDeployedProxiesByConfiguration(
                    CONFIGURATION_ID,
                    1
                )),
            ]).to.deep.equal([f.proxy])
            expect([
                ...(await f.isbeFactory.getDeployedProxiesByConfiguration(
                    CONFIGURATION_ID,
                    2
                )),
            ]).to.deep.equal([])
        })
    })

    describe('rollback of proxies that follow configuration version 0', () => {
        /** The floating proxy's own access control: its deployer is DEFAULT_ADMIN_ROLE there too. */
        async function floating(f: Fixture) {
            const accessControl = (
                await ethers.getContractAt(
                    'AccessControlFacet',
                    f.floatingProxy
                )
            ).connect(f.admin) as unknown as AccessControlFacet
            const loupe = (await ethers.getContractAt(
                'IsbeLoupeFacet',
                f.floatingProxy
            )) as unknown as IsbeLoupeFacet
            return { accessControl, loupe }
        }

        it('GIVEN ProofFacet deployed as business version 2 WHEN a configuration is registered with the explicit business version 1 THEN every selector is routed to version 1', async () => {
            const f = await loadFixture(deployOriginalFixture)
            const { bytecode } = await ethers.getContractFactory('ProofFacet')
            const proofFacet = (
                await getEvent(
                    'Deployed',
                    await f.isbeFactory.deploy(BUSINESS_ID, bytecode),
                    f.isbeFactory
                )
            ).args.businessAddress as string

            // A configuration routes the business version it names (ISBECORE-711).
            const version = (
                await getEvent(
                    'ConfigurationSet',
                    await f.isbeFactory.setConfiguration(CONFIGURATION_ID, [
                        { businessId: BUSINESS_ID, version: 1 },
                    ]),
                    f.isbeFactory
                )
            ).args.version as bigint

            expect(
                [
                    ...(await f.isbeFactory.getConfiguration(
                        CONFIGURATION_ID,
                        version
                    )),
                ].map((data) => [data.businessId, data.version])
            ).to.deep.include([BUSINESS_ID, 1n])
            const iface = (await ethers.getContractFactory('ProofFacet'))
                .interface
            for (const name of SELECTOR_NAMES)
                expect(
                    await f.isbeFactory.facetAddress(
                        CONFIGURATION_ID,
                        version,
                        iface.getFunction(name)!.selector
                    )
                ).to.equal(f.originalFacet)
            const routed = await f.isbeFactory.facetAddresses(
                CONFIGURATION_ID,
                version
            )
            expect(routed).to.include(f.originalFacet)
            expect(routed).not.to.include(proofFacet)
        })

        it('GIVEN a proxy on version 0 moved to ProofFacet by step 2 WHEN a configuration naming the original business version is registered THEN it runs the original facet again', async () => {
            const f = await loadFixture(deployOriginalFixture)
            const { loupe } = await floating(f)
            await stageProof(f)

            // Re-registering the original business version rolls back every proxy on
            // version 0, because the configuration routes the version it names (ISBECORE-711).
            await f.isbeFactory.setConfiguration(CONFIGURATION_ID, [
                { businessId: BUSINESS_ID, version: 1 },
            ])

            expect(await facetOfEverySelector(loupe)).to.deep.equal(
                SELECTOR_NAMES.map(() => f.originalFacet)
            )
            expect(await proxyConfiguration(f.floatingProxy)).to.deep.equal([
                CONFIGURATION_ID,
                0n,
            ])
        })

        it('GIVEN a proxy on version 0 moved to ProofFacet by step 2 WHEN pinned to configuration version 1 with the task THEN it runs the original facet again', async () => {
            const f = await loadFixture(deployOriginalFixture)
            const { accessControl, loupe } = await floating(f)
            await stageProof(f)

            await accessControl.grantRole(CONFIGURATION_MANAGER_ROLE, f.admin)
            const result = await hre.run(
                'setIsbeProxyConfiguration',
                await switchArgs(f, {
                    proxy: f.floatingProxy,
                    configVersion: '1',
                    expectedCurrentVersion: '0',
                    expectedFacet: f.originalFacet,
                })
            )
            await accessControl.revokeRole(CONFIGURATION_MANAGER_ROLE, f.admin)

            expect(result.diff.changed).to.have.length(SELECTOR_NAMES.length)
            expect(await facetOfEverySelector(loupe)).to.deep.equal(
                SELECTOR_NAMES.map(() => f.originalFacet)
            )
            expect(await proxyConfiguration(f.floatingProxy)).to.deep.equal([
                CONFIGURATION_ID,
                1n,
            ])
            expect([
                ...(await accessControl.getRoleMembers(
                    CONFIGURATION_MANAGER_ROLE,
                    0,
                    10
                )),
            ]).to.deep.equal([f.factoryAddress])
        })

        it('GIVEN a proxy on version 0 and no proxy admin to lend the role WHEN the original bytecode is deployed again as business version 3 and registered THEN the proxy follows it back to the original code at a new address', async () => {
            const f = await loadFixture(deployOriginalFixture)
            const { loupe } = await floating(f)
            await stageProof(f)

            const redeployed = (
                await getEvent(
                    'Deployed',
                    await f.isbeFactory.deploy(
                        BUSINESS_ID,
                        legacyFacet.bytecode
                    ),
                    f.isbeFactory
                )
            ).args
            expect(redeployed.version).to.equal(3n)
            await f.isbeFactory.setConfiguration(CONFIGURATION_ID, [
                { businessId: BUSINESS_ID, version: 3 },
            ])

            expect(await facetOfEverySelector(loupe)).to.deep.equal(
                SELECTOR_NAMES.map(() => redeployed.businessAddress)
            )
            expect(redeployed.businessAddress).not.to.equal(f.originalFacet)
            expect(
                await ethers.provider.getCode(redeployed.businessAddress)
            ).to.equal(await ethers.provider.getCode(f.originalFacet))
        })

        it('GIVEN a proxy on version 0 pinned to the current configuration version before step 2 WHEN the Proof configuration is registered THEN it keeps the original facet until switched', async () => {
            const f = await loadFixture(deployOriginalFixture)
            const { accessControl, loupe } = await floating(f)

            await accessControl.grantRole(CONFIGURATION_MANAGER_ROLE, f.admin)
            const pinned = await hre.run(
                'setIsbeProxyConfiguration',
                await switchArgs(f, {
                    proxy: f.floatingProxy,
                    configVersion: '1',
                    expectedCurrentVersion: '0',
                })
            )
            await accessControl.revokeRole(CONFIGURATION_MANAGER_ROLE, f.admin)
            expect(pinned.diff).to.deep.equal({
                changed: [],
                added: [],
                removed: [],
                interfaces: [],
            })

            await stageProof(f)

            expect(await facetOfEverySelector(loupe)).to.deep.equal(
                SELECTOR_NAMES.map(() => f.originalFacet)
            )
        })
    })

    /** Arguments for the setIsbeProxyConfiguration task, as the runbook passes them. */
    async function switchArgs(
        f: Fixture,
        overrides: Record<string, unknown> = {}
    ): Promise<Record<string, unknown>> {
        const { chainId } = await ethers.provider.getNetwork()
        return {
            proxy: f.proxy,
            factory: f.factoryAddress,
            configId: CONFIGURATION_ID,
            configVersion: '2',
            expectedChainId: chainId.toString(),
            expectedGenesisHash: (await ethers.provider.getBlock(0))!.hash,
            expectedCurrentVersion: '1',
            allowedBusinessIds: [BUSINESS_ID],
            watchRoles: [HASH_TIMESTAMP_ROLE],
            ...overrides,
        }
    }

    async function proofSelectors(f: Fixture) {
        return [
            ...(await f.isbeFactory.facetFunctionSelectors(
                CONFIGURATION_ID,
                1,
                f.originalFacet
            )),
        ].map((s) => s.toLowerCase())
    }

    describe('setIsbeProxyConfiguration and getIsbeProxyConfiguration tasks', () => {
        it('GIVEN the staged Proof configuration WHEN the tasks switch and read the proxy THEN it runs ProofFacet, the switch is reported and the stale index is flagged', async () => {
            const f = await loadFixture(deployOriginalFixture)
            const { proofFacet, configurationVersion } = await stageProof(f)
            const args = await switchArgs(f, {
                configVersion: configurationVersion.toString(),
                expectedFacet: proofFacet,
            })

            const before = await hre.run('getIsbeProxyConfiguration', {
                proxy: f.proxy,
            })
            expect(before).to.deep.equal({
                configurationManagement: f.factoryAddress,
                configurationId: CONFIGURATION_ID,
                version: 1n,
                indexed: { configurationId: CONFIGURATION_ID, version: 1n },
                stale: false,
            })

            // Checked and simulated first: without CONFIGURATION_MANAGER_ROLE nothing is sent.
            const nonce = await ethers.provider.getTransactionCount(f.admin)
            await expect(
                hre.run('setIsbeProxyConfiguration', args)
            ).to.be.rejectedWith(/lacks CONFIGURATION_MANAGER_ROLE/)
            expect(await ethers.provider.getTransactionCount(f.admin)).to.equal(
                nonce
            )

            await f.accessControl.grantRole(CONFIGURATION_MANAGER_ROLE, f.admin)
            const result = await hre.run('setIsbeProxyConfiguration', args)
            await f.accessControl.revokeRole(
                CONFIGURATION_MANAGER_ROLE,
                f.admin
            )

            expect(result.dryRun).to.equal(false)
            expect(result.previous.version).to.equal(1n)
            expect(result.current).to.deep.equal({
                configurationManagement: f.factoryAddress,
                configurationId: CONFIGURATION_ID,
                version: configurationVersion,
            })
            expect(
                result.diff.changed.map((c: { selector: string }) => c.selector)
            ).to.have.members(await proofSelectors(f))
            for (const change of result.diff.changed) {
                expect(change.from).to.equal(f.originalFacet)
                expect(change.to).to.equal(proofFacet)
            }
            expect(result.diff.added).to.deep.equal([])
            expect(result.diff.removed).to.deep.equal([])
            expect(result.diff.interfaces).to.deep.equal([])
            expect(result.interfaces[INTERFACE_ID]).to.equal(true)
            const receipt = (await ethers.provider.getTransactionReceipt(
                result.transactionHash
            ))!
            expect(receipt.gasUsed).to.be.lessThan(100_000n)
            expect(result.gasUsed).to.equal(receipt.gasUsed)
            expect(await facetOfEverySelector(f.loupe)).to.deep.equal(
                SELECTOR_NAMES.map(() => proofFacet)
            )

            const after = await hre.run('getIsbeProxyConfiguration', {
                proxy: f.proxy,
            })
            expect(after.version).to.equal(configurationVersion)
            expect(after.indexed).to.deep.equal({
                configurationId: CONFIGURATION_ID,
                version: 1n,
            })
            expect(after.stale).to.equal(true)
        })

        it('GIVEN --dry-run WHEN every check passes THEN reports the plan, writes it and sends nothing', async () => {
            const f = await loadFixture(deployOriginalFixture)
            const { proofFacet } = await stageProof(f)
            await f.accessControl.grantRole(CONFIGURATION_MANAGER_ROLE, f.admin)
            const nonce = await ethers.provider.getTransactionCount(f.admin)
            const out = join(
                mkdtempSync(join(tmpdir(), 'proof-dry-run-')),
                'plan.json'
            )

            const result = await hre.run(
                'setIsbeProxyConfiguration',
                await switchArgs(f, {
                    expectedFacet: proofFacet,
                    dryRun: true,
                    out,
                })
            )

            expect(await ethers.provider.getTransactionCount(f.admin)).to.equal(
                nonce
            )
            expect(await proxyConfiguration(f.proxy)).to.deep.equal([
                CONFIGURATION_ID,
                1n,
            ])
            expect(result.dryRun).to.equal(true)
            expect(result.transactionHash).to.equal(undefined)
            expect(result.gasEstimate > 0n).to.equal(true)
            expect(result.diff.changed).to.have.length(
                (await proofSelectors(f)).length
            )
            const written = JSON.parse(readFileSync(out, 'utf8'))
            expect(written.dryRun).to.equal(true)
            expect(written.target.version).to.equal('2')
            expect(written.calldata).to.equal(result.calldata)
        })

        it('GIVEN --dry-run --simulate-from the factory WHEN no role has been lent yet THEN the switch is simulated as the factory and nothing is granted or sent', async () => {
            const f = await loadFixture(deployOriginalFixture)
            const { proofFacet } = await stageProof(f)
            const nonce = await ethers.provider.getTransactionCount(f.admin)

            const result = await hre.run(
                'setIsbeProxyConfiguration',
                await switchArgs(f, {
                    expectedFacet: proofFacet,
                    dryRun: true,
                    simulateFrom: f.factoryAddress,
                })
            )

            expect(result.simulatedFrom).to.equal(f.factoryAddress)
            expect(result.roles[CONFIGURATION_MANAGER_ROLE]).to.deep.equal([
                f.factoryAddress,
            ])
            expect(await ethers.provider.getTransactionCount(f.admin)).to.equal(
                nonce
            )
            expect(
                await f.accessControl.hasRole(
                    CONFIGURATION_MANAGER_ROLE,
                    f.admin
                )
            ).to.equal(false)
            await expect(
                hre.run(
                    'setIsbeProxyConfiguration',
                    await switchArgs(f, { simulateFrom: f.factoryAddress })
                )
            ).to.be.rejectedWith(/only for a dry run/)
        })

        it('GIVEN another network, genesis, configuration management, configuration id or current version WHEN switching THEN rejects before simulating', async () => {
            const f = await loadFixture(deployOriginalFixture)
            await stageProof(f)
            await f.accessControl.grantRole(CONFIGURATION_MANAGER_ROLE, f.admin)
            const reject = async (
                overrides: Record<string, unknown>,
                message: RegExp
            ) =>
                expect(
                    hre.run(
                        'setIsbeProxyConfiguration',
                        await switchArgs(f, { dryRun: true, ...overrides })
                    )
                ).to.be.rejectedWith(message)

            await reject(
                { expectedChainId: '1' },
                /Wrong network: chain id 31337, expected 1/
            )
            await reject(
                { expectedGenesisHash: id('another genesis') },
                /Wrong network: genesis/
            )
            await reject(
                { factory: f.notaryA.address },
                /uses configuration management/
            )
            await reject(
                { configId: CONFIGURATION_ID_ERC20 },
                /runs configuration/
            )
            await reject(
                { expectedCurrentVersion: '2' },
                /is on version 1, expected 2/
            )
            await reject({ configVersion: '0' }, /Target version 0/)
            await reject({ configVersion: '1' }, /already on version 1/)
            await reject({ configVersion: '9' }, /v9 is not registered/)
            await reject(
                { init: [f.originalFacet], data: ['0x'] },
                /pass allowInit/
            )
            await reject({ allowedBusinessIds: [] }, /allowedBusinessIds/)
            // Environments can share a chain id: the genesis hash is mandatory.
            await reject(
                { expectedGenesisHash: undefined },
                /expected-?genesis-?hash/i
            )
        })

        it('GIVEN a newer built-in pause facet registered with the Proof configuration WHEN switching THEN rejects the unrelated facet change and sends nothing', async () => {
            const f = await loadFixture(deployOriginalFixture)
            const { bytecode } =
                await ethers.getContractFactory('ISBEPauseFacet')
            await f.isbeFactory.deploy(BASE_RESOLVER_KEYS.PAUSE!, bytecode)
            const { proofFacet } = await stageProof(f)
            await f.accessControl.grantRole(CONFIGURATION_MANAGER_ROLE, f.admin)
            const nonce = await ethers.provider.getTransactionCount(f.admin)

            await expect(
                hre.run(
                    'setIsbeProxyConfiguration',
                    await switchArgs(f, { expectedFacet: proofFacet })
                )
            ).to.be.rejectedWith(
                new RegExp(
                    `business id ${BASE_RESOLVER_KEYS.PAUSE!.toLowerCase()}, not allowed to change`
                )
            )
            expect(await ethers.provider.getTransactionCount(f.admin)).to.equal(
                nonce
            )
            expect(await proxyConfiguration(f.proxy)).to.deep.equal([
                CONFIGURATION_ID,
                1n,
            ])
        })

        it('GIVEN another business logic version deployed between steps 1 and 2 WHEN switching with the facet step 1 produced THEN the switch is simulated, because the configuration routes the version it names', async () => {
            const f = await loadFixture(deployOriginalFixture)
            const { bytecode } = await ethers.getContractFactory('ProofFacet')
            const step1 = (
                await getEvent(
                    'Deployed',
                    await f.isbeFactory.deploy(BUSINESS_ID, bytecode),
                    f.isbeFactory
                )
            ).args
            // Somebody deploys business version 3 before step 2 is run.
            await f.isbeFactory.deploy(BUSINESS_ID, legacyFacet.bytecode)
            await f.isbeFactory.setConfiguration(CONFIGURATION_ID, [
                { businessId: BUSINESS_ID, version: step1.version },
            ])

            const result = await hre.run(
                'setIsbeProxyConfiguration',
                await switchArgs(f, {
                    expectedFacet: step1.businessAddress,
                    dryRun: true,
                    simulateFrom: f.factoryAddress,
                })
            )

            expect(result.dryRun).to.equal(true)
            expect(result.diff.changed).to.have.length(
                (await proofSelectors(f)).length
            )
        })

        it('GIVEN CONFIGURATION_MANAGER_ROLE left with another account WHEN switching THEN rejects until that grant is revoked', async () => {
            const f = await loadFixture(deployOriginalFixture)
            const { proofFacet } = await stageProof(f)
            await f.accessControl.grantRole(
                CONFIGURATION_MANAGER_ROLE,
                f.notaryB.address
            )
            await f.accessControl.grantRole(CONFIGURATION_MANAGER_ROLE, f.admin)
            const args = await switchArgs(f, {
                expectedFacet: proofFacet,
                dryRun: true,
            })

            await expect(
                hre.run('setIsbeProxyConfiguration', args)
            ).to.be.rejectedWith(
                new RegExp(`also held by ${f.notaryB.address}`)
            )

            await f.accessControl.revokeRole(
                CONFIGURATION_MANAGER_ROLE,
                f.notaryB.address
            )
            await hre.run('setIsbeProxyConfiguration', args)
        })

        it('GIVEN a paused proxy WHEN switching THEN rejects before simulating', async () => {
            const f = await loadFixture(deployOriginalFixture)
            await stageProof(f)
            await f.accessControl.grantRole(CONFIGURATION_MANAGER_ROLE, f.admin)
            await f.isbeFactory.pauseIsbe(f.proxy)

            await expect(
                hre.run(
                    'setIsbeProxyConfiguration',
                    await switchArgs(f, { dryRun: true })
                )
            ).to.be.rejectedWith(/is paused/)
        })
    })
})
