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
import { AbiCoder, keccak256, sha256, toQuantity, ZeroHash } from 'ethers'
import { network } from 'hardhat'
import { loadFixture } from '@nomicfoundation/hardhat-network-helpers'
import { randomBytes32 } from '../support'
import { TRUSTED_ISSUERS_REGISTRY_RESOLVER_KEY } from '../../utils/constants'

import {
    IssuerType,
    TEST_DOMAIN,
    OTHER_DOMAIN,
    createDidDocument,
    deployContractsFixture,
    deployWithDidsFixture,
} from './utils/trustedIssuersRegistry.fixtures'

import {
    EventValidator,
    TrustedIssuerTestBuilder,
} from './utils/trustedIssuersRegistry.helpers'

// ============================================================================
// Tests
// ============================================================================

describe('TrustedIssuersRegistry', () => {
    describe('Contract Initialization', () => {
        it('should have correct business ID and interfaces', async () => {
            const ctx = await loadFixture(deployContractsFixture)

            expect(
                await ctx.trustedIssuersRegistryFacet!.businessIdIntrospection()
            ).to.be.equal(TRUSTED_ISSUERS_REGISTRY_RESOLVER_KEY)

            expect(
                await ctx.trustedIssuersRegistryFacet!.interfacesIntrospection()
            ).to.be.deep.equal(['0xbaa02d31'])
        })
    })

    describe('setAttributeMetadata', () => {
        describe('Access Control', () => {
            it('reverts when contract is paused', async () => {
                const ctx = await loadFixture(deployContractsFixture)
                await ctx.pause!.pause()

                await expect(
                    ctx.trustedIssuersRegistry!.setAttributeMetadata(
                        ZeroHash,
                        IssuerType.NONE,
                        ZeroHash,
                        ZeroHash,
                        ZeroHash,
                        TEST_DOMAIN
                    )
                ).to.be.revertedWithCustomError(ctx.pause!, 'IsPaused')
            })

            it('access control is via _checkEligibility, not _did controller check', async () => {
                // NOTE: setAttributeMetadata access control is handled by _checkEligibility
                // which validates that the caller controls _taoDid (the accreditor's DID),
                // NOT _did (the recipient's DID). This allows a TAO to create an accreditation
                // for an issuer whose DID the TAO doesn't control.
                // The ControllerNotAuthorized error is NOT expected here - the test
                // 'reverts when sender does not control the TAO DID' in 'TAO/TI Controller Validation'
                // tests the correct access control behavior.
                const ctx = await loadFixture(deployWithDidsFixture)

                // Non-admin cannot create ROOT_TAO (validated by _checkEligibility)
                await expect(
                    ctx.trustedIssuersRegistry
                        .connect(ctx.alice)
                        .setAttributeMetadata(
                            ctx.aliceDid,
                            IssuerType.ROOT_TAO,
                            randomBytes32(),
                            ZeroHash,
                            ZeroHash,
                            TEST_DOMAIN
                        )
                ).to.be.revertedWithCustomError(
                    ctx.trustedIssuersRegistryFacet,
                    'SenderCannotInteractWithRootTao'
                )
            })
        })

        describe('Input Validation', () => {
            it('reverts when issuerType is NONE', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)

                await expect(
                    ctx.trustedIssuersRegistry.setAttributeMetadata(
                        ctx.adminDid,
                        IssuerType.NONE,
                        randomBytes32(),
                        ZeroHash,
                        ZeroHash,
                        TEST_DOMAIN
                    )
                ).to.be.revertedWithCustomError(
                    ctx.trustedIssuersRegistryFacet,
                    'InvalidIssuerType'
                )
            })

            it('reverts when revisionId is zero', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)

                await expect(
                    ctx.trustedIssuersRegistry.setAttributeMetadata(
                        ctx.adminDid,
                        IssuerType.ROOT_TAO,
                        ZeroHash,
                        ZeroHash,
                        ZeroHash,
                        TEST_DOMAIN
                    )
                ).to.be.revertedWithCustomError(
                    ctx.trustedIssuersRegistryFacet,
                    'EmptyBytes32'
                )
            })

            it('reverts when attribute is owned by another issuer', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const sharedRevisionId = randomBytes32()

                // Admin creates an attribute with this revision ID
                await ctx.trustedIssuersRegistry.setAttributeMetadata(
                    ctx.adminDid,
                    IssuerType.ROOT_TAO,
                    sharedRevisionId,
                    ZeroHash,
                    ZeroHash,
                    TEST_DOMAIN
                )

                // Bob tries to use the same revision ID
                await expect(
                    ctx.trustedIssuersRegistry
                        .connect(ctx.bob)
                        .setAttributeMetadata(
                            ctx.bobDid,
                            IssuerType.ROOT_TAO,
                            sharedRevisionId,
                            ZeroHash,
                            ZeroHash,
                            TEST_DOMAIN
                        )
                ).to.be.revertedWithCustomError(
                    ctx.trustedIssuersRegistryFacet,
                    'AttributeOwnedByAnotherIssuer'
                )
            })
        })

        describe('Authorization Rules', () => {
            describe('ROOT_TAO permissions', () => {
                it('allows admin to create ROOT_TAO', async () => {
                    const ctx = await loadFixture(deployWithDidsFixture)
                    const revisionId = randomBytes32()

                    await expect(
                        ctx.trustedIssuersRegistry.setAttributeMetadata(
                            ctx.adminDid,
                            IssuerType.ROOT_TAO,
                            revisionId,
                            ZeroHash,
                            ZeroHash,
                            TEST_DOMAIN
                        )
                    ).to.not.be.reverted
                })

                it('prevents non-admin from creating ROOT_TAO', async () => {
                    const ctx = await loadFixture(deployWithDidsFixture)

                    await expect(
                        ctx.trustedIssuersRegistry
                            .connect(ctx.bob)
                            .setAttributeMetadata(
                                ctx.bobDid,
                                IssuerType.ROOT_TAO,
                                randomBytes32(),
                                ZeroHash,
                                ZeroHash,
                                TEST_DOMAIN
                            )
                    ).to.be.revertedWithCustomError(
                        ctx.trustedIssuersRegistryFacet,
                        'SenderCannotInteractWithRootTao'
                    )
                })
            })

            describe('TAO/TI Controller Validation', () => {
                it('reverts when sender does not control the TAO DID', async () => {
                    const ctx = await loadFixture(deployWithDidsFixture)
                    const builder = new TrustedIssuerTestBuilder(ctx)
                    const rootTao = await builder.createRootTao(ctx.adminDid)

                    await expect(
                        ctx.trustedIssuersRegistry
                            .connect(ctx.bob)
                            .setAttributeMetadata(
                                ctx.bobDid,
                                IssuerType.TAO,
                                randomBytes32(),
                                ctx.adminDid,
                                rootTao,
                                TEST_DOMAIN
                            )
                    ).to.be.revertedWithCustomError(
                        ctx.trustedIssuersRegistryFacet,
                        'ControllerNotAuthorized'
                    )
                })

                it('reverts when TAO DID does not have ROOT_TAO or TAO issuer type', async () => {
                    const ctx = await loadFixture(deployWithDidsFixture)

                    // Bob controls bobDid but it has no TAO/ROOT_TAO attribute
                    await expect(
                        ctx.trustedIssuersRegistry
                            .connect(ctx.bob)
                            .setAttributeMetadata(
                                ctx.bobDid,
                                IssuerType.TI,
                                randomBytes32(),
                                ctx.bobDid,
                                randomBytes32(),
                                TEST_DOMAIN
                            )
                    ).to.be.revertedWithCustomError(
                        ctx.trustedIssuersRegistryFacet,
                        'SenderIsNotTaoOrRootTao'
                    )
                })
            })

            describe('Trust Chain Validation', () => {
                it('prevents switching trust chains using another TAO accreditation of the same DID (ISBECORE-596)', async () => {
                    const ctx = await loadFixture(deployWithDidsFixture)
                    const builder = new TrustedIssuerTestBuilder(ctx)
                    const tiDid = await createDidDocument(
                        ctx.didRegistry,
                        ctx.wallet.deriveChild(1),
                        ctx.notBefore,
                        ctx.notAfter
                    )

                    const firstRootTao = await builder.createRootTao(
                        ctx.adminDid
                    )
                    const secondRootTao = await builder.createRootTao(
                        ctx.aliceDid
                    )
                    const firstTao = await builder.createTao(
                        ctx.bobDid,
                        ctx.adminDid,
                        firstRootTao
                    )
                    const secondTao = await builder.createTao(
                        ctx.bobDid,
                        ctx.aliceDid,
                        secondRootTao,
                        ctx.alice
                    )
                    const tiId = await builder.createTi(
                        tiDid,
                        ctx.bobDid,
                        firstTao,
                        ctx.bob
                    )

                    const original =
                        await ctx.trustedIssuersRegistry.getLatestRevisionAttribute(
                            tiDid,
                            tiId
                        )
                    expect(original.rootTao).to.equal(ctx.adminDid)

                    await expect(
                        ctx.trustedIssuersRegistry
                            .connect(ctx.bob)
                            .setAttributeMetadata(
                                tiDid,
                                IssuerType.TI,
                                tiId,
                                ctx.bobDid,
                                secondTao,
                                TEST_DOMAIN
                            )
                    ).to.be.revertedWithCustomError(
                        ctx.trustedIssuersRegistryFacet,
                        'SenderIsNotTaoOrRootTaoOf'
                    )

                    const latest =
                        await ctx.trustedIssuersRegistry.getLatestRevisionAttribute(
                            tiDid,
                            tiId
                        )
                    expect(latest.rootTao).to.equal(original.rootTao)
                })

                it('prevents update from different trust chain', async () => {
                    const ctx = await loadFixture(deployWithDidsFixture)
                    const builder = new TrustedIssuerTestBuilder(ctx)

                    // Create two separate ROOT_TAOs
                    const adminRootTao = await builder.createRootTao(
                        ctx.adminDid
                    )
                    const bobRootTao = await builder.createRootTao(ctx.bobDid)

                    // Create TI for Bob under admin's trust chain
                    const tiRevisionId = await builder.createTi(
                        ctx.bobDid,
                        ctx.adminDid,
                        adminRootTao
                    )

                    // Bob tries to update using his own trust chain
                    await expect(
                        ctx.trustedIssuersRegistry
                            .connect(ctx.bob)
                            .setAttributeMetadata(
                                ctx.bobDid,
                                IssuerType.TI,
                                tiRevisionId,
                                ctx.bobDid,
                                bobRootTao,
                                TEST_DOMAIN
                            )
                    )
                        .to.be.revertedWithCustomError(
                            ctx.trustedIssuersRegistryFacet,
                            'SenderIsNotTaoOrRootTaoOf'
                        )
                        .withArgs(ctx.bobDid)
                })
            })

            describe('Coverage Tests - _checkEligibility', () => {
                it('allows TAO (not ROOT_TAO) to authorize operations (line 489)', async () => {
                    const ctx = await loadFixture(deployWithDidsFixture)
                    const builder = new TrustedIssuerTestBuilder(ctx)

                    // Create ROOT_TAO for admin
                    const adminRootTao = await builder.createRootTao(
                        ctx.adminDid
                    )

                    // Create TAO for Bob (IssuerType.TAO, not ROOT_TAO)
                    const bobTao = await builder.createTao(
                        ctx.bobDid,
                        ctx.adminDid,
                        adminRootTao
                    )

                    // Ensure Alice DID exists with Bob as controller
                    await builder.ensureAliceDid()

                    // Bob (TAO) creates TI for Alice - should succeed
                    const tiRevision = await builder.createTi(
                        ctx.aliceDid,
                        ctx.bobDid,
                        bobTao,
                        ctx.bob
                    )

                    // Verify attribute was created
                    const attribute =
                        await ctx.trustedIssuersRegistry.getRevisionAttribute(
                            ctx.aliceDid,
                            tiRevision,
                            tiRevision
                        )
                    expect(attribute.did).to.equal(ctx.aliceDid)
                    expect(attribute.issuerType).to.equal(IssuerType.TI)
                })

                it('returns early for new attributes (line 500)', async () => {
                    const ctx = await loadFixture(deployWithDidsFixture)
                    const builder = new TrustedIssuerTestBuilder(ctx)

                    // Create ROOT_TAO for Bob
                    const bobRootTao = await builder.createRootTao(ctx.bobDid)

                    // Ensure Alice DID with Bob as controller
                    await builder.ensureAliceDid()

                    // Bob creates NEW TI for Alice
                    const newTiRevision = await builder.createTi(
                        ctx.aliceDid,
                        ctx.bobDid,
                        bobRootTao,
                        ctx.bob
                    )

                    // Verify it's a new attribute (only 1 revision)
                    const [, total] =
                        await ctx.trustedIssuersRegistry.getIssuerAttributeRevisions(
                            ctx.aliceDid,
                            newTiRevision,
                            1,
                            10
                        )
                    expect(total).to.equal(1)
                })

                describe('ROOT_TAO updating an accreditation of its chain (ISBECORE-598)', () => {
                    // Alice is a ROOT_TAO without the admin role, Bob a TAO under her and
                    // tiDid a TI accredited by Bob
                    async function rootTaoHierarchy() {
                        const ctx = await loadFixture(deployWithDidsFixture)
                        const builder = new TrustedIssuerTestBuilder(ctx)
                        const tiDid = await createDidDocument(
                            ctx.didRegistry,
                            ctx.wallet.deriveChild(1),
                            ctx.notBefore,
                            ctx.notAfter
                        )
                        const rootTaoId = await builder.createRootTao(
                            ctx.aliceDid
                        )
                        const taoId = await builder.createTao(
                            ctx.bobDid,
                            ctx.aliceDid,
                            rootTaoId,
                            ctx.alice
                        )
                        const tiId = await builder.createTi(
                            tiDid,
                            ctx.bobDid,
                            taoId,
                            ctx.bob
                        )
                        return { ctx, tiDid, rootTaoId, taoId, tiId }
                    }

                    it('GIVEN a TI issued by TAO Bob under ROOT_TAO Alice WHEN Alice updates it THEN its TAO is still Bob', async () => {
                        const { ctx, tiDid, rootTaoId, tiId } =
                            await rootTaoHierarchy()

                        await expect(
                            ctx.trustedIssuersRegistry
                                .connect(ctx.alice)
                                .setAttributeMetadata(
                                    tiDid,
                                    IssuerType.TI,
                                    tiId,
                                    ctx.aliceDid,
                                    rootTaoId,
                                    TEST_DOMAIN
                                )
                        ).to.not.be.reverted

                        const latest =
                            await ctx.trustedIssuersRegistry.getLatestRevisionAttribute(
                                tiDid,
                                tiId
                            )
                        expect(latest.tao).to.equal(ctx.bobDid)
                        expect(latest.rootTao).to.equal(ctx.aliceDid)
                    })

                    it('GIVEN a TAO accreditation issued directly by ROOT_TAO Alice WHEN Alice updates it THEN its issuer is still Alice', async () => {
                        const { ctx, rootTaoId, taoId } =
                            await rootTaoHierarchy()

                        await expect(
                            ctx.trustedIssuersRegistry
                                .connect(ctx.alice)
                                .setAttributeMetadata(
                                    ctx.bobDid,
                                    IssuerType.TAO,
                                    taoId,
                                    ctx.aliceDid,
                                    rootTaoId,
                                    TEST_DOMAIN
                                )
                        ).to.not.be.reverted

                        const latest =
                            await ctx.trustedIssuersRegistry.getLatestRevisionAttribute(
                                ctx.bobDid,
                                taoId
                            )
                        expect(latest.tao).to.equal(ctx.aliceDid)
                        expect(latest.rootTao).to.equal(ctx.aliceDid)
                    })

                    it('GIVEN a TI issued by Bob WHEN ROOT_TAO Alice changes its type to TAO THEN its TAO is still Bob', async () => {
                        const { ctx, tiDid, rootTaoId, tiId } =
                            await rootTaoHierarchy()

                        await ctx.trustedIssuersRegistry
                            .connect(ctx.alice)
                            .setAttributeMetadata(
                                tiDid,
                                IssuerType.TAO,
                                tiId,
                                ctx.aliceDid,
                                rootTaoId,
                                TEST_DOMAIN
                            )

                        const latest =
                            await ctx.trustedIssuersRegistry.getLatestRevisionAttribute(
                                tiDid,
                                tiId
                            )
                        expect(latest.issuerType).to.equal(IssuerType.TAO)
                        expect(latest.tao).to.equal(ctx.bobDid)
                        expect(latest.rootTao).to.equal(ctx.aliceDid)
                    })

                    it('GIVEN a TI issued by Bob WHEN the admin updates it with its own ROOT_TAO THEN the admin can move it to its chain', async () => {
                        const { ctx, tiDid, tiId } = await rootTaoHierarchy()
                        const builder = new TrustedIssuerTestBuilder(ctx)
                        const adminRootTao = await builder.createRootTao(
                            ctx.adminDid
                        )

                        await ctx.trustedIssuersRegistry.setAttributeMetadata(
                            tiDid,
                            IssuerType.TI,
                            tiId,
                            ctx.adminDid,
                            adminRootTao,
                            TEST_DOMAIN
                        )

                        const latest =
                            await ctx.trustedIssuersRegistry.getLatestRevisionAttribute(
                                tiDid,
                                tiId
                            )
                        expect(latest.tao).to.equal(ctx.adminDid)
                        expect(latest.rootTao).to.equal(ctx.adminDid)
                    })
                })

                it('allows update via taoDid trust chain (line 503)', async () => {
                    const ctx = await loadFixture(deployWithDidsFixture)
                    const builder = new TrustedIssuerTestBuilder(ctx)

                    // Create hierarchy
                    const { taoRevisionId, tiRevisionId } =
                        await builder.createCompleteHierarchy()

                    // Bob updates Alice's attribute using same TAO
                    await expect(
                        ctx.trustedIssuersRegistry
                            .connect(ctx.bob)
                            .setAttributeMetadata(
                                ctx.aliceDid,
                                IssuerType.TI,
                                tiRevisionId,
                                ctx.bobDid,
                                taoRevisionId,
                                TEST_DOMAIN
                            )
                    ).to.not.be.reverted

                    // Verify new revision was created
                    const [, total] =
                        await ctx.trustedIssuersRegistry.getIssuerAttributeRevisions(
                            ctx.aliceDid,
                            tiRevisionId,
                            1,
                            10
                        )
                    expect(total).to.equal(2)
                })
            })
        })

        describe('Accreditation Lifecycle', () => {
            it('prevents creating a TAO with a revoked ROOT_TAO accreditation', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const builder = new TrustedIssuerTestBuilder(ctx)
                const rootTao = await builder.createRootTao(ctx.bobDid)

                await ctx.trustedIssuersRegistry.setAttributeMetadata(
                    ctx.bobDid,
                    IssuerType.REVOKED,
                    rootTao,
                    ctx.bobDid,
                    rootTao,
                    TEST_DOMAIN
                )

                await expect(
                    ctx.trustedIssuersRegistry
                        .connect(ctx.bob)
                        .setAttributeMetadata(
                            ctx.aliceDid,
                            IssuerType.TAO,
                            randomBytes32(),
                            ctx.bobDid,
                            rootTao,
                            TEST_DOMAIN
                        )
                ).to.be.revertedWithCustomError(
                    ctx.trustedIssuersRegistryFacet,
                    'SenderIsNotTaoOrRootTao'
                )
            })

            describe('revoked accreditations are final (ISBECORE-599)', () => {
                // Bob holds a TAO accreditation issued by the admin's ROOT_TAO
                async function revokedTao() {
                    const ctx = await loadFixture(deployWithDidsFixture)
                    const builder = new TrustedIssuerTestBuilder(ctx)
                    const rootTao = await builder.createRootTao(ctx.adminDid)
                    const taoId = await builder.createTao(
                        ctx.bobDid,
                        ctx.adminDid,
                        rootTao
                    )
                    await ctx.trustedIssuersRegistry.setAttributeMetadata(
                        ctx.bobDid,
                        IssuerType.REVOKED,
                        taoId,
                        ctx.adminDid,
                        rootTao,
                        TEST_DOMAIN
                    )
                    return { ctx, builder, rootTao, taoId }
                }

                it('GIVEN an active TAO accreditation WHEN its ROOT_TAO changes it to TI THEN the type is updated', async () => {
                    const ctx = await loadFixture(deployWithDidsFixture)
                    const builder = new TrustedIssuerTestBuilder(ctx)
                    const rootTao = await builder.createRootTao(ctx.adminDid)
                    const taoId = await builder.createTao(
                        ctx.bobDid,
                        ctx.adminDid,
                        rootTao
                    )

                    await ctx.trustedIssuersRegistry.setAttributeMetadata(
                        ctx.bobDid,
                        IssuerType.TI,
                        taoId,
                        ctx.adminDid,
                        rootTao,
                        TEST_DOMAIN
                    )

                    const latest =
                        await ctx.trustedIssuersRegistry.getLatestRevisionAttribute(
                            ctx.bobDid,
                            taoId
                        )
                    expect(latest.issuerType).to.equal(IssuerType.TI)
                })

                it('GIVEN a revoked accreditation WHEN the admin changes its type to TI THEN it fails and the accreditation stays revoked', async () => {
                    const { ctx, rootTao, taoId } = await revokedTao()

                    await expect(
                        ctx.trustedIssuersRegistry.setAttributeMetadata(
                            ctx.bobDid,
                            IssuerType.TI,
                            taoId,
                            ctx.adminDid,
                            rootTao,
                            TEST_DOMAIN
                        )
                    )
                        .to.be.revertedWithCustomError(
                            ctx.trustedIssuersRegistryFacet,
                            'AttributeIsRevoked'
                        )
                        .withArgs(ctx.bobDid, taoId)

                    const latest =
                        await ctx.trustedIssuersRegistry.getLatestRevisionAttribute(
                            ctx.bobDid,
                            taoId
                        )
                    expect(latest.issuerType).to.equal(IssuerType.REVOKED)
                })

                it('GIVEN a revoked accreditation WHEN it is revoked again THEN it fails', async () => {
                    const { ctx, rootTao, taoId } = await revokedTao()

                    await expect(
                        ctx.trustedIssuersRegistry.setAttributeMetadata(
                            ctx.bobDid,
                            IssuerType.REVOKED,
                            taoId,
                            ctx.adminDid,
                            rootTao,
                            TEST_DOMAIN
                        )
                    ).to.be.revertedWithCustomError(
                        ctx.trustedIssuersRegistryFacet,
                        'AttributeIsRevoked'
                    )
                })

                it('GIVEN a revoked accreditation WHEN its holder adds data THEN it fails', async () => {
                    const { ctx, taoId } = await revokedTao()

                    await expect(
                        ctx.trustedIssuersRegistry
                            .connect(ctx.bob)
                            .setAttributeData(ctx.bobDid, taoId, '0x1234')
                    )
                        .to.be.revertedWithCustomError(
                            ctx.trustedIssuersRegistryFacet,
                            'AttributeIsRevoked'
                        )
                        .withArgs(ctx.bobDid, taoId)
                })

                it('GIVEN a revoked accreditation WHEN its ROOT_TAO issues a new one to the same DID THEN the new one is active', async () => {
                    const { ctx, builder, rootTao } = await revokedTao()

                    const newTaoId = await builder.createTao(
                        ctx.bobDid,
                        ctx.adminDid,
                        rootTao
                    )

                    const latest =
                        await ctx.trustedIssuersRegistry.getLatestRevisionAttribute(
                            ctx.bobDid,
                            newTaoId
                        )
                    expect(latest.issuerType).to.equal(IssuerType.TAO)
                })
            })
        })

        describe('Revision ID Collision Protection', () => {
            it('creates revision successfully with unique ID', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const validator = new EventValidator(
                    ctx.trustedIssuersRegistryFacet.interface
                )
                const uniqueRevisionId = randomBytes32()

                const tx =
                    await ctx.trustedIssuersRegistry.setAttributeMetadata(
                        ctx.adminDid,
                        IssuerType.ROOT_TAO,
                        uniqueRevisionId,
                        ZeroHash,
                        ZeroHash,
                        TEST_DOMAIN
                    )

                await validator.expectAttributeMetadataSet(tx, {
                    did: ctx.adminDid,
                    issuerType: IssuerType.ROOT_TAO.toString(),
                    revisionId: uniqueRevisionId,
                    taoDid: ctx.adminDid,
                    attributeIdTao: ZeroHash,
                    attributeId: uniqueRevisionId,
                    newRevisionId: uniqueRevisionId,
                    rootTaoDid: ctx.adminDid,
                    domain: TEST_DOMAIN,
                })

                const attribute =
                    await ctx.trustedIssuersRegistry.getRevisionAttribute(
                        ctx.adminDid,
                        uniqueRevisionId,
                        uniqueRevisionId
                    )
                expect(attribute.did).to.equal(ctx.adminDid)
            })

            it('reverts when different issuer tries to use same revision ID', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const sharedRevisionId = randomBytes32()

                // Admin creates attribute
                await ctx.trustedIssuersRegistry.setAttributeMetadata(
                    ctx.adminDid,
                    IssuerType.ROOT_TAO,
                    sharedRevisionId,
                    ZeroHash,
                    ZeroHash,
                    TEST_DOMAIN
                )

                // Verify it's owned by admin
                const adminAttr =
                    await ctx.trustedIssuersRegistry.getRevisionAttribute(
                        ctx.adminDid,
                        sharedRevisionId,
                        sharedRevisionId
                    )
                expect(adminAttr.did).to.equal(ctx.adminDid)

                // Bob tries to use same revision ID
                const builder = new TrustedIssuerTestBuilder(ctx)
                const bobRootTao = await builder.createRootTao(ctx.bobDid)

                await expect(
                    ctx.trustedIssuersRegistry
                        .connect(ctx.bob)
                        .setAttributeMetadata(
                            ctx.bobDid,
                            IssuerType.TI,
                            sharedRevisionId, // COLLISION
                            ctx.bobDid,
                            bobRootTao,
                            TEST_DOMAIN
                        )
                ).to.be.revertedWithCustomError(
                    ctx.trustedIssuersRegistryFacet,
                    'AttributeOwnedByAnotherIssuer'
                )
            })

            it('allows same issuer to create multiple revisions', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const builder = new TrustedIssuerTestBuilder(ctx)

                const rootTao = await builder.createRootTao(ctx.adminDid)
                const tiAttr = await builder.createTi(
                    ctx.adminDid,
                    ZeroHash,
                    rootTao
                )

                // Add first data revision
                const data1 = '0xaabbccdd'
                const revision1 = await builder.addAttributeData(
                    ctx.adminDid,
                    tiAttr,
                    data1
                )

                // Add second data revision
                const data2 = '0x11223344'
                const revision2 = await builder.addAttributeData(
                    ctx.adminDid,
                    tiAttr,
                    data2
                )

                expect(revision1).to.not.equal(revision2)

                // Verify both exist
                const [, total] =
                    await ctx.trustedIssuersRegistry.getIssuerAttributeRevisions(
                        ctx.adminDid,
                        tiAttr,
                        1,
                        10
                    )
                expect(total).to.equal(3) // Initial + 2 data revisions
            })
        })

        describe('Success Cases', () => {
            it('creates ROOT_TAO attribute with correct events', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const validator = new EventValidator(
                    ctx.trustedIssuersRegistryFacet.interface
                )
                const revisionId = randomBytes32()

                const tx =
                    await ctx.trustedIssuersRegistry.setAttributeMetadata(
                        ctx.adminDid,
                        IssuerType.ROOT_TAO,
                        revisionId,
                        ZeroHash,
                        ZeroHash,
                        TEST_DOMAIN
                    )

                await validator.expectAttributeMetadataSet(tx, {
                    did: ctx.adminDid,
                    issuerType: IssuerType.ROOT_TAO.toString(),
                    revisionId,
                    taoDid: ctx.adminDid,
                    attributeIdTao: ZeroHash,
                    attributeId: revisionId,
                    newRevisionId: revisionId,
                    rootTaoDid: ctx.adminDid,
                    domain: TEST_DOMAIN,
                })
            })

            it('creates TI attribute under TAO trust chain', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const validator = new EventValidator(
                    ctx.trustedIssuersRegistryFacet.interface
                )

                const rootTao = randomBytes32()
                await ctx.trustedIssuersRegistry.setAttributeMetadata(
                    ctx.adminDid,
                    IssuerType.ROOT_TAO,
                    rootTao,
                    ZeroHash,
                    ZeroHash,
                    TEST_DOMAIN
                )

                const tiRevision = randomBytes32()
                const tx =
                    await ctx.trustedIssuersRegistry.setAttributeMetadata(
                        ctx.adminDid,
                        IssuerType.TI,
                        tiRevision,
                        ZeroHash,
                        rootTao,
                        TEST_DOMAIN
                    )

                await validator.expectAttributeMetadataSet(tx, {
                    did: ctx.adminDid,
                    issuerType: IssuerType.TI.toString(),
                    revisionId: tiRevision,
                    taoDid: ZeroHash,
                    attributeIdTao: rootTao,
                    attributeId: tiRevision,
                    newRevisionId: tiRevision,
                    rootTaoDid: ZeroHash,
                    domain: TEST_DOMAIN,
                })
            })

            it('creates new revision for existing attribute', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const builder = new TrustedIssuerTestBuilder(ctx)

                const rootTao = await builder.createRootTao(ctx.adminDid)
                const initialTi = await builder.createTi(
                    ctx.adminDid,
                    ZeroHash,
                    rootTao
                )

                // Create new revision by passing SAME revisionId
                await ctx.trustedIssuersRegistry.setAttributeMetadata(
                    ctx.adminDid,
                    IssuerType.TI,
                    initialTi, // Same revision ID triggers update
                    ZeroHash,
                    rootTao,
                    TEST_DOMAIN
                )

                // Verify latest revision updated (should be a new hash, not initialTi)
                const latestRevision =
                    await ctx.trustedIssuersRegistry.getLatestRevisionAttributeId(
                        ctx.adminDid,
                        initialTi
                    )
                expect(latestRevision).to.not.equal(initialTi)

                // Verify we have 2 revisions now
                const [, total] =
                    await ctx.trustedIssuersRegistry.getIssuerAttributeRevisions(
                        ctx.adminDid,
                        initialTi,
                        1,
                        10
                    )
                expect(total).to.equal(2)
            })
        })
    })

    describe('setAttributeData', () => {
        describe('Access Control', () => {
            it('reverts when contract is paused', async () => {
                const ctx = await loadFixture(deployContractsFixture)
                await ctx.pause!.pause()

                await expect(
                    ctx.trustedIssuersRegistry!.setAttributeData(
                        ZeroHash,
                        ZeroHash,
                        '0x'
                    )
                ).to.be.revertedWithCustomError(ctx.pause!, 'IsPaused')
            })

            it('reverts when caller is not a controller', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)

                await expect(
                    ctx.trustedIssuersRegistry
                        .connect(ctx.alice)
                        .setAttributeData(
                            ctx.adminDid,
                            randomBytes32(),
                            '0xdead'
                        )
                ).to.be.revertedWithCustomError(
                    ctx.trustedIssuersRegistryFacet,
                    'ControllerNotAuthorized'
                )
            })
        })

        describe('Input Validation', () => {
            it('reverts when DID is zero', async () => {
                const ctx = await loadFixture(deployContractsFixture)

                await expect(
                    ctx.trustedIssuersRegistry!.setAttributeData(
                        ZeroHash,
                        randomBytes32(),
                        '0xdead'
                    )
                ).to.be.revertedWithCustomError(
                    ctx.trustedIssuersRegistryFacet!,
                    'EmptyBytes32'
                )
            })

            it('reverts when attributeId is zero', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)

                await expect(
                    ctx.trustedIssuersRegistry.setAttributeData(
                        ctx.adminDid,
                        ZeroHash,
                        '0xdead'
                    )
                ).to.be.revertedWithCustomError(
                    ctx.trustedIssuersRegistryFacet,
                    'EmptyBytes32'
                )
            })

            it('reverts when Attribute does not exist', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)

                await expect(
                    ctx.trustedIssuersRegistry.setAttributeData(
                        ctx.adminDid,
                        randomBytes32(),
                        '0xdead'
                    )
                ).to.be.reverted
            })

            it('reverts when attribute ID does not belong to the specified DID (line 620)', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const builder = new TrustedIssuerTestBuilder(ctx)

                // Create attributes for both admin and bob
                const adminAttr = await builder.createTi(
                    ctx.adminDid,
                    ZeroHash,
                    ZeroHash
                )
                const bobAttr = await builder.createTi(
                    ctx.bobDid,
                    ZeroHash,
                    ZeroHash
                )

                // First, ensure Admin's DID has some attributes by creating a revision
                await ctx.trustedIssuersRegistry.setAttributeMetadata(
                    ctx.adminDid,
                    IssuerType.TI,
                    randomBytes32(),
                    ctx.adminDid,
                    adminAttr,
                    TEST_DOMAIN
                )

                // Now try to set data for Bob's attribute using Admin's DID (mismatch)
                await expect(
                    ctx.trustedIssuersRegistry.setAttributeData(
                        ctx.adminDid, // Using admin's DID
                        bobAttr, // But trying to access Bob's attribute
                        '0x'
                    )
                ).to.be.revertedWithCustomError(
                    ctx.trustedIssuersRegistryFacet,
                    'AttributeHasNotBeenFound'
                )
            })

            it('reverts when attributeData is empty', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)

                const builder = new TrustedIssuerTestBuilder(ctx)
                const rootTao = await builder.createRootTao(ctx.adminDid)
                const tiAttr = await builder.createTi(
                    ctx.adminDid,
                    ZeroHash,
                    rootTao
                )

                await expect(
                    ctx.trustedIssuersRegistry.setAttributeData(
                        ctx.adminDid,
                        tiAttr,
                        '0x'
                    )
                ).to.be.revertedWithCustomError(
                    ctx.trustedIssuersRegistryFacet,
                    'EmptyBytes'
                )
            })
        })

        describe('Edge Cases - Hash Collision', () => {
            it('reverts when same issuer tries to add duplicate data (same hash)', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                new TrustedIssuerTestBuilder(ctx)

                // STEP 1: Create ROOT_TAO
                const rootTaoRevisionId = randomBytes32()
                await ctx.trustedIssuersRegistry.setAttributeMetadata(
                    ctx.adminDid,
                    IssuerType.ROOT_TAO,
                    rootTaoRevisionId,
                    ZeroHash,
                    ZeroHash,
                    TEST_DOMAIN
                )

                // STEP 2: Create TI attribute
                const tiAttributeId = randomBytes32()
                await ctx.trustedIssuersRegistry.setAttributeMetadata(
                    ctx.adminDid,
                    IssuerType.TI,
                    tiAttributeId,
                    ZeroHash,
                    rootTaoRevisionId,
                    TEST_DOMAIN
                )

                // STEP 3: Add data revision
                const attributeData = '0xdeadbeef'
                await ctx.trustedIssuersRegistry.setAttributeData(
                    ctx.adminDid,
                    tiAttributeId,
                    attributeData
                )

                // STEP 4: Try to add the EXACT SAME data again
                // This should fail because sha256(attributeData) already exists as a revisionId
                await expect(
                    ctx.trustedIssuersRegistry.setAttributeData(
                        ctx.adminDid,
                        tiAttributeId,
                        attributeData // Same data = same hash = collision
                    )
                ).to.be.revertedWithCustomError(
                    ctx.trustedIssuersRegistryFacet,
                    'AttributeOwnedByAnotherIssuer'
                )
            })
        })

        describe('Success Cases', () => {
            it('adds data to existing attribute and emits events', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const validator = new EventValidator(
                    ctx.trustedIssuersRegistryFacet.interface
                )
                const builder = new TrustedIssuerTestBuilder(ctx)

                const rootTao = await builder.createRootTao(ctx.adminDid)
                const tiAttr = await builder.createTi(
                    ctx.adminDid,
                    ZeroHash,
                    rootTao
                )

                const data = '0xdead'
                const tx = await ctx.trustedIssuersRegistry.setAttributeData(
                    ctx.adminDid,
                    tiAttr,
                    data
                )

                await validator.expectAttributeDataSet(tx, {
                    did: ctx.adminDid,
                    attributeId: tiAttr,
                    revisionId: sha256(data),
                    issuerType: IssuerType.TI.toString(),
                    attributeData: data,
                })

                // Verify data was stored
                const attr =
                    await ctx.trustedIssuersRegistry.getRevisionAttribute(
                        ctx.adminDid,
                        tiAttr,
                        sha256(data)
                    )
                expect(attr.attribData).to.equal(data)
            })
        })
    })

    describe('Query Functions', () => {
        describe('getIssuer', () => {
            it('returns false and 0 for non-existent DID', async () => {
                const ctx = await loadFixture(deployContractsFixture)
                const [noAttrs, count] =
                    await ctx.trustedIssuersRegistry!.getIssuer(randomBytes32())

                expect(noAttrs).to.be.false
                expect(count).to.equal(0)
            })

            it('returns true and count for issuer with no accepted attributes', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const builder = new TrustedIssuerTestBuilder(ctx)

                await builder.createTi(ctx.adminDid, ZeroHash, ZeroHash)

                const [noAttrsAccepted, count] =
                    await ctx.trustedIssuersRegistry.getIssuer(ctx.adminDid)

                expect(noAttrsAccepted).to.be.true
                expect(count).to.equal(1)
            })

            it('returns false and count for issuer with accepted attributes', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const builder = new TrustedIssuerTestBuilder(ctx)

                const tiAttr = await builder.createTi(
                    ctx.adminDid,
                    ZeroHash,
                    ZeroHash
                )
                await builder.addAttributeData(ctx.adminDid, tiAttr, '0xdead')

                const [noAttrsAccepted, count] =
                    await ctx.trustedIssuersRegistry.getIssuer(ctx.adminDid)

                expect(noAttrsAccepted).to.be.false
                expect(count).to.equal(1)
            })
        })

        describe('getIssuers', () => {
            it('returns empty array when no issuers registered', async () => {
                const ctx = await loadFixture(deployContractsFixture)
                const [issuers, total] =
                    await ctx.trustedIssuersRegistry!.getIssuers(1, 10)

                expect(issuers.length).to.equal(0)
                expect(total).to.equal(0)
            })

            it('returns paginated issuers', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const builder = new TrustedIssuerTestBuilder(ctx)

                await builder.createRootTao(ctx.adminDid)

                const [issuers, total] =
                    await ctx.trustedIssuersRegistry.getIssuers(1, 10)

                expect(total).to.equal(1)
                expect(issuers.length).to.equal(1)
                expect(issuers[0]).to.equal(ctx.adminDid)
            })
        })

        describe('getIssuerAttributes', () => {
            it('returns empty array for DID with no attributes', async () => {
                const ctx = await loadFixture(deployContractsFixture)
                const [attrs, total] =
                    await ctx.trustedIssuersRegistry!.getIssuerAttributes(
                        randomBytes32(),
                        1,
                        10
                    )

                expect(total).to.equal(0)
                expect(attrs.length).to.equal(0)
            })

            it('returns paginated attributes', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const builder = new TrustedIssuerTestBuilder(ctx)

                await builder.createTi(ctx.adminDid, ZeroHash, ZeroHash)
                await builder.createTi(ctx.adminDid, ZeroHash, ZeroHash)

                const [attrs, total] =
                    await ctx.trustedIssuersRegistry.getIssuerAttributes(
                        ctx.adminDid,
                        1,
                        10
                    )

                expect(total).to.equal(2)
                expect(attrs.length).to.equal(2)
            })
        })

        describe('getIssuerAttributeRevisions', () => {
            it('returns empty for non-existent attribute', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const [revisions, total] =
                    await ctx.trustedIssuersRegistry.getIssuerAttributeRevisions(
                        ctx.adminDid,
                        randomBytes32(),
                        1,
                        10
                    )

                expect(total).to.equal(0)
                expect(revisions.length).to.equal(0)
            })

            it('returns all revisions for attribute', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const builder = new TrustedIssuerTestBuilder(ctx)

                const attr = await builder.createTi(
                    ctx.adminDid,
                    ZeroHash,
                    ZeroHash
                )
                await builder.addAttributeData(ctx.adminDid, attr, '0xdead')
                await builder.addAttributeData(ctx.adminDid, attr, '0xbeef')

                const [, total] =
                    await ctx.trustedIssuersRegistry.getIssuerAttributeRevisions(
                        ctx.adminDid,
                        attr,
                        1,
                        10
                    )

                expect(total).to.equal(3) // Initial + 2 data revisions
            })

            it('returns empty when DID and attributeId mismatch', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const builder = new TrustedIssuerTestBuilder(ctx)

                // IMPORTANT: Bob must have attributes first (so length != 0)
                // This ensures we test the SECOND part of the OR condition (line 350)
                await builder.createTi(ctx.bobDid, ZeroHash, ZeroHash)

                // Verify Bob has attributes
                const [bobAttrs] =
                    await ctx.trustedIssuersRegistry.getIssuerAttributes(
                        ctx.bobDid,
                        1,
                        10
                    )
                expect(bobAttrs.length).to.be.greaterThan(0) // Bob HAS attributes

                // Create attribute for admin AFTER Bob has attributes
                const adminAttr = await builder.createTi(
                    ctx.adminDid,
                    ZeroHash,
                    ZeroHash
                )

                // Query Bob's DID with admin's attribute
                // $.issuerStore[bobDid].attributes.length != 0 (FALSE - has attributes)
                // bobDid != attributeMetadata.did (TRUE - attribute belongs to admin)
                // This should trigger line 350: _did != attributeMetadata.did
                const [revisions, total] =
                    await ctx.trustedIssuersRegistry.getIssuerAttributeRevisions(
                        ctx.bobDid, // Bob's DID (has attributes)
                        adminAttr, // Admin's attribute (belongs to admin.did != bob.did)
                        1,
                        10
                    )

                expect(total).to.equal(0)
                expect(revisions.length).to.equal(0)
            })
        })

        describe('getLatestRevisionAttributeId', () => {
            it('returns zero hash for non-existent DID', async () => {
                const ctx = await loadFixture(deployContractsFixture)
                const latest =
                    await ctx.trustedIssuersRegistry!.getLatestRevisionAttributeId(
                        randomBytes32(),
                        ZeroHash
                    )

                expect(latest).to.equal(ZeroHash)
            })

            it('returns latest revision ID', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const builder = new TrustedIssuerTestBuilder(ctx)

                const attr = await builder.createTi(
                    ctx.adminDid,
                    ZeroHash,
                    ZeroHash
                )
                const dataRevision = await builder.addAttributeData(
                    ctx.adminDid,
                    attr,
                    '0xdead'
                )

                const latest =
                    await ctx.trustedIssuersRegistry.getLatestRevisionAttributeId(
                        ctx.adminDid,
                        attr
                    )

                expect(latest).to.equal(dataRevision)
            })
        })

        describe('getRevisionAttribute', () => {
            it('returns empty struct for non-existent DID', async () => {
                const ctx = await loadFixture(deployContractsFixture)
                const attr =
                    await ctx.trustedIssuersRegistry!.getRevisionAttribute(
                        randomBytes32(),
                        ZeroHash,
                        ZeroHash
                    )

                expect(attr.did).to.equal(ZeroHash)
            })

            it('returns full attribute details', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const builder = new TrustedIssuerTestBuilder(ctx)

                const rootTao = await builder.createRootTao(ctx.adminDid)

                const attr =
                    await ctx.trustedIssuersRegistry.getRevisionAttribute(
                        ctx.adminDid,
                        rootTao,
                        rootTao
                    )

                expect(attr.did).to.equal(ctx.adminDid)
                expect(attr.attributeId).to.equal(rootTao)
                expect(attr.issuerType).to.equal(IssuerType.ROOT_TAO)
            })

            it('returns empty struct when attributeId does not belong to DID', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const builder = new TrustedIssuerTestBuilder(ctx)

                // Create attribute for admin
                const adminAttr = await builder.createTi(
                    ctx.adminDid,
                    ZeroHash,
                    ZeroHash
                )

                // Create attribute for Bob
                await builder.createTi(ctx.bobDid, ZeroHash, ZeroHash)

                // Try to get admin's attribute using Bob's DID (mismatch)
                const attr =
                    await ctx.trustedIssuersRegistry.getRevisionAttribute(
                        ctx.bobDid, // Bob's DID
                        adminAttr, // Admin's attribute (mismatch!)
                        adminAttr
                    )

                expect(attr.did).to.equal(ZeroHash) // Empty struct
            })

            it('returns empty struct when revisionId belongs to another attribute of the same DID (ISBECORE-595)', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const builder = new TrustedIssuerTestBuilder(ctx)

                const firstAttributeId = await builder.createTi(
                    ctx.adminDid,
                    ZeroHash,
                    ZeroHash
                )
                const secondAttributeId = await builder.createTi(
                    ctx.adminDid,
                    ZeroHash,
                    ZeroHash
                )

                const attr =
                    await ctx.trustedIssuersRegistry.getRevisionAttribute(
                        ctx.adminDid,
                        firstAttributeId,
                        secondAttributeId
                    )

                expect(attr.did).to.equal(ZeroHash)
            })

            it('returns empty when revisionId does not belong to the DID', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const builder = new TrustedIssuerTestBuilder(ctx)

                // Create attributes for both admin and bob
                const adminAttr = await builder.createTi(
                    ctx.adminDid,
                    ZeroHash,
                    ZeroHash
                )
                const bobAttr = await builder.createTi(
                    ctx.bobDid,
                    ZeroHash,
                    ZeroHash
                )

                // Add data to admin's attribute
                const data = '0xdeadbeef'
                const adminDataRevision = await builder.addAttributeData(
                    ctx.adminDid,
                    adminAttr,
                    data
                )

                // Query with Bob's DID, Bob's attributeId (passes line 412),
                // but admin's revisionId (fails line 420: attributeMetadata.did != _did)
                const attr =
                    await ctx.trustedIssuersRegistry.getRevisionAttribute(
                        ctx.bobDid, // Bob's DID
                        bobAttr, // Bob's attribute ID (passes line 412)
                        adminDataRevision // Admin's revision (belongs to admin.did, not bob.did!)
                    )

                expect(attr.did).to.equal(ZeroHash) // Empty struct
            })
        })

        describe('attribute and revision identifiers (ISBECORE-601)', () => {
            /** Attribute A1 of the admin with the revisions A1, R1 and R2 */
            const attributeWithRevisions = async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const builder = new TrustedIssuerTestBuilder(ctx)
                const a1 = await builder.createTi(
                    ctx.adminDid,
                    ZeroHash,
                    ZeroHash
                )
                const r1 = await builder.addAttributeData(
                    ctx.adminDid,
                    a1,
                    '0x01'
                )
                const r2 = await builder.addAttributeData(
                    ctx.adminDid,
                    a1,
                    '0x02'
                )
                return { ctx, a1, r1, r2 }
            }

            it('GIVEN revisions A1, R1 and R2 WHEN querying R2 of A1 THEN it returns attribute A1 and revision R2', async () => {
                const { ctx, a1, r2 } = await attributeWithRevisions()

                const attr =
                    await ctx.trustedIssuersRegistry.getRevisionAttribute(
                        ctx.adminDid,
                        a1,
                        r2
                    )

                expect(attr.attributeId).to.equal(a1)
                expect(attr.revisionId).to.equal(r2)
                expect(attr.attribData).to.equal('0x02')
            })

            it('GIVEN revisions A1, R1 and R2 WHEN querying the latest revision of A1 THEN it returns attribute A1 and revision R2', async () => {
                const { ctx, a1, r2 } = await attributeWithRevisions()

                const attr =
                    await ctx.trustedIssuersRegistry.getLatestRevisionAttribute(
                        ctx.adminDid,
                        a1
                    )

                expect(attr.attributeId).to.equal(a1)
                expect(attr.revisionId).to.equal(r2)
            })

            it('GIVEN an attribute A1 WHEN querying revision A1 of A1 THEN it returns attribute A1 and revision A1', async () => {
                const { ctx, a1 } = await attributeWithRevisions()

                const attr =
                    await ctx.trustedIssuersRegistry.getRevisionAttribute(
                        ctx.adminDid,
                        a1,
                        a1
                    )

                expect(attr.attributeId).to.equal(a1)
                expect(attr.revisionId).to.equal(a1)
            })

            it('GIVEN revisions A1, R1 and R2 WHEN the attribute is identified by R1 THEN R2 is still found as a revision of A1', async () => {
                const { ctx, a1, r1, r2 } = await attributeWithRevisions()

                const attr =
                    await ctx.trustedIssuersRegistry.getRevisionAttribute(
                        ctx.adminDid,
                        r1,
                        r2
                    )

                expect(attr.attributeId).to.equal(a1)
                expect(attr.revisionId).to.equal(r2)
            })
        })

        describe('getLatestRevisionAttribute', () => {
            it('returns empty struct for non-existent attribute', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const attr =
                    await ctx.trustedIssuersRegistry.getLatestRevisionAttribute(
                        ctx.adminDid,
                        ZeroHash
                    )

                expect(attr.did).to.equal(ZeroHash)
            })

            it('returns latest revision details', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const builder = new TrustedIssuerTestBuilder(ctx)

                const tiAttr = await builder.createTi(
                    ctx.adminDid,
                    ZeroHash,
                    ZeroHash
                )
                const data = '0xdead'
                await builder.addAttributeData(ctx.adminDid, tiAttr, data)

                const attr =
                    await ctx.trustedIssuersRegistry.getLatestRevisionAttribute(
                        ctx.adminDid,
                        tiAttr
                    )

                expect(attr.did).to.equal(ctx.adminDid)
                expect(attr.attribData).to.equal(data)
            })
        })
    })

    describe('Domain of the accreditations (ISBECORE-594)', () => {
        // educación = TEST_DOMAIN, salud = OTHER_DOMAIN
        const setRootTao = async (
            ctx: Awaited<ReturnType<typeof deployWithDidsFixture>>,
            did: string,
            domain: string
        ) => {
            const id = randomBytes32()
            await ctx.trustedIssuersRegistry.setAttributeMetadata(
                did,
                IssuerType.ROOT_TAO,
                id,
                ZeroHash,
                ZeroHash,
                domain
            )
            return id
        }

        it('GIVEN a ROOT_TAO in a domain WHEN its holder accredits a TAO THEN the TAO inherits the domain', async () => {
            const ctx = await loadFixture(deployWithDidsFixture)
            const rootTao = await setRootTao(ctx, ctx.bobDid, TEST_DOMAIN)

            const taoId = randomBytes32()
            await ctx.trustedIssuersRegistry
                .connect(ctx.bob)
                .setAttributeMetadata(
                    ctx.aliceDid,
                    IssuerType.TAO,
                    taoId,
                    ctx.bobDid,
                    rootTao,
                    TEST_DOMAIN
                )

            const root =
                await ctx.trustedIssuersRegistry.getLatestRevisionAttribute(
                    ctx.bobDid,
                    rootTao
                )
            const tao =
                await ctx.trustedIssuersRegistry.getLatestRevisionAttribute(
                    ctx.aliceDid,
                    taoId
                )
            expect(root.domain).to.equal(TEST_DOMAIN)
            expect(tao.domain).to.equal(TEST_DOMAIN)
        })

        it('GIVEN an entity with a ROOT_TAO in educación and a TI in salud WHEN it accredits a TAO in salud THEN it is rejected', async () => {
            const ctx = await loadFixture(deployWithDidsFixture)
            const bobRootTaoEducacion = await setRootTao(
                ctx,
                ctx.bobDid,
                TEST_DOMAIN
            )
            const adminRootTaoSalud = await setRootTao(
                ctx,
                ctx.adminDid,
                OTHER_DOMAIN
            )
            const bobTiSalud = randomBytes32()
            await ctx.trustedIssuersRegistry.setAttributeMetadata(
                ctx.bobDid,
                IssuerType.TI,
                bobTiSalud,
                ctx.adminDid,
                adminRootTaoSalud,
                OTHER_DOMAIN
            )

            // With the ROOT_TAO of educación
            await expect(
                ctx.trustedIssuersRegistry
                    .connect(ctx.bob)
                    .setAttributeMetadata(
                        ctx.aliceDid,
                        IssuerType.TAO,
                        randomBytes32(),
                        ctx.bobDid,
                        bobRootTaoEducacion,
                        OTHER_DOMAIN
                    )
            )
                .to.be.revertedWithCustomError(
                    ctx.trustedIssuersRegistryFacet,
                    'DomainMismatch'
                )
                .withArgs(OTHER_DOMAIN, TEST_DOMAIN)

            // With the TI of salud
            await expect(
                ctx.trustedIssuersRegistry
                    .connect(ctx.bob)
                    .setAttributeMetadata(
                        ctx.aliceDid,
                        IssuerType.TAO,
                        randomBytes32(),
                        ctx.bobDid,
                        bobTiSalud,
                        OTHER_DOMAIN
                    )
            ).to.be.revertedWithCustomError(
                ctx.trustedIssuersRegistryFacet,
                'SenderIsNotTaoOrRootTao'
            )
        })

        it('GIVEN a TAO accreditation in salud WHEN its accreditor updates it with its ROOT_TAO of educación THEN it is rejected and the accreditation does not change', async () => {
            const ctx = await loadFixture(deployWithDidsFixture)
            const bobRootTaoEducacion = await setRootTao(
                ctx,
                ctx.bobDid,
                TEST_DOMAIN
            )
            const bobRootTaoSalud = await setRootTao(
                ctx,
                ctx.bobDid,
                OTHER_DOMAIN
            )
            const aliceTaoSalud = randomBytes32()
            await ctx.trustedIssuersRegistry
                .connect(ctx.bob)
                .setAttributeMetadata(
                    ctx.aliceDid,
                    IssuerType.TAO,
                    aliceTaoSalud,
                    ctx.bobDid,
                    bobRootTaoSalud,
                    OTHER_DOMAIN
                )

            await expect(
                ctx.trustedIssuersRegistry
                    .connect(ctx.bob)
                    .setAttributeMetadata(
                        ctx.aliceDid,
                        IssuerType.TI,
                        aliceTaoSalud,
                        ctx.bobDid,
                        bobRootTaoEducacion,
                        TEST_DOMAIN
                    )
            )
                .to.be.revertedWithCustomError(
                    ctx.trustedIssuersRegistryFacet,
                    'DomainMismatch'
                )
                .withArgs(TEST_DOMAIN, OTHER_DOMAIN)

            const tao =
                await ctx.trustedIssuersRegistry.getLatestRevisionAttribute(
                    ctx.aliceDid,
                    aliceTaoSalud
                )
            expect(tao.issuerType).to.equal(IssuerType.TAO)
            expect(tao.domain).to.equal(OTHER_DOMAIN)
        })

        it('GIVEN a TAO accreditation in a domain WHEN its accreditor updates it in the same domain THEN it is updated', async () => {
            const ctx = await loadFixture(deployWithDidsFixture)
            const rootTao = await setRootTao(ctx, ctx.bobDid, TEST_DOMAIN)
            const taoId = randomBytes32()
            const bob = ctx.trustedIssuersRegistry.connect(ctx.bob)
            await bob.setAttributeMetadata(
                ctx.aliceDid,
                IssuerType.TAO,
                taoId,
                ctx.bobDid,
                rootTao,
                TEST_DOMAIN
            )

            await expect(
                bob.setAttributeMetadata(
                    ctx.aliceDid,
                    IssuerType.REVOKED,
                    taoId,
                    ctx.bobDid,
                    rootTao,
                    TEST_DOMAIN
                )
            ).to.not.be.reverted

            const tao =
                await ctx.trustedIssuersRegistry.getLatestRevisionAttribute(
                    ctx.aliceDid,
                    taoId
                )
            expect(tao.issuerType).to.equal(IssuerType.REVOKED)
            expect(tao.domain).to.equal(TEST_DOMAIN)
        })

        it('GIVEN the admin WHEN it accredits under a TAO of another domain THEN it is rejected too', async () => {
            const ctx = await loadFixture(deployWithDidsFixture)
            const rootTao = await setRootTao(ctx, ctx.bobDid, TEST_DOMAIN)

            await expect(
                ctx.trustedIssuersRegistry.setAttributeMetadata(
                    ctx.aliceDid,
                    IssuerType.TI,
                    randomBytes32(),
                    ctx.bobDid,
                    rootTao,
                    OTHER_DOMAIN
                )
            )
                .to.be.revertedWithCustomError(
                    ctx.trustedIssuersRegistryFacet,
                    'DomainMismatch'
                )
                .withArgs(OTHER_DOMAIN, TEST_DOMAIN)
        })

        it('GIVEN a zero domain WHEN calling setAttributeMetadata THEN it fails with InvalidDomain', async () => {
            const ctx = await loadFixture(deployWithDidsFixture)

            await expect(
                ctx.trustedIssuersRegistry.setAttributeMetadata(
                    ctx.adminDid,
                    IssuerType.ROOT_TAO,
                    randomBytes32(),
                    ZeroHash,
                    ZeroHash,
                    ZeroHash
                )
            ).to.be.revertedWithCustomError(
                ctx.trustedIssuersRegistryFacet,
                'InvalidDomain'
            )
        })

        it('GIVEN an accreditation with a domain WHEN its holder adds the data THEN the new revision keeps the domain and the event carries it', async () => {
            const ctx = await loadFixture(deployWithDidsFixture)
            const validator = new EventValidator(
                ctx.trustedIssuersRegistryFacet.interface
            )
            const rootTao = randomBytes32()
            const tx = await ctx.trustedIssuersRegistry.setAttributeMetadata(
                ctx.bobDid,
                IssuerType.ROOT_TAO,
                rootTao,
                ZeroHash,
                ZeroHash,
                OTHER_DOMAIN
            )
            await validator.expectAttributeMetadataSet(tx, {
                did: ctx.bobDid,
                issuerType: IssuerType.ROOT_TAO.toString(),
                revisionId: rootTao,
                taoDid: ctx.bobDid,
                attributeIdTao: ZeroHash,
                attributeId: rootTao,
                newRevisionId: rootTao,
                rootTaoDid: ctx.bobDid,
                domain: OTHER_DOMAIN,
            })

            await ctx.trustedIssuersRegistry
                .connect(ctx.bob)
                .setAttributeData(ctx.bobDid, rootTao, '0xbeef')

            const latest =
                await ctx.trustedIssuersRegistry.getLatestRevisionAttribute(
                    ctx.bobDid,
                    rootTao
                )
            expect(latest.attribData).to.equal('0xbeef')
            expect(latest.domain).to.equal(OTHER_DOMAIN)
        })

        describe('GIVEN accreditations written before the domain was stored', () => {
            // Storage of the TIR (_ISSUER_STORAGE_POSITION): attributeMetadataStore is the
            // third member of Issuers and domain the sixth slot of AttributeMetadata
            const ISSUER_STORAGE_POSITION =
                0x68cda611a370aa0f838913dcacf77607f50aaf4928b5c181b28a027aee7c4500n
            const ATTRIBUTE_METADATA_STORE_SLOT = ISSUER_STORAGE_POSITION + 2n
            const DOMAIN_OFFSET = 5n

            /** Leaves a revision as it was before the upgrade: without domain */
            const clearDomain = async (
                ctx: Awaited<ReturnType<typeof deployWithDidsFixture>>,
                revisionId: string
            ) => {
                const base = BigInt(
                    keccak256(
                        AbiCoder.defaultAbiCoder().encode(
                            ['bytes32', 'uint256'],
                            [revisionId, ATTRIBUTE_METADATA_STORE_SLOT]
                        )
                    )
                )
                await network.provider.send('hardhat_setStorageAt', [
                    await ctx.trustedIssuersRegistry.getAddress(),
                    toQuantity(base + DOMAIN_OFFSET),
                    ZeroHash,
                ])
            }

            it('GIVEN a legacy ROOT_TAO WHEN its holder accredits a TAO THEN it fails with DomainMismatch', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const rootTao = await setRootTao(ctx, ctx.bobDid, TEST_DOMAIN)
                await clearDomain(ctx, rootTao)

                await expect(
                    ctx.trustedIssuersRegistry
                        .connect(ctx.bob)
                        .setAttributeMetadata(
                            ctx.aliceDid,
                            IssuerType.TAO,
                            randomBytes32(),
                            ctx.bobDid,
                            rootTao,
                            OTHER_DOMAIN
                        )
                )
                    .to.be.revertedWithCustomError(
                        ctx.trustedIssuersRegistryFacet,
                        'DomainMismatch'
                    )
                    .withArgs(OTHER_DOMAIN, ZeroHash)
            })

            it('GIVEN a legacy ROOT_TAO WHEN the admin accredits a TAO under it THEN it fails with DomainMismatch too', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const rootTao = await setRootTao(ctx, ctx.bobDid, TEST_DOMAIN)
                await clearDomain(ctx, rootTao)

                await expect(
                    ctx.trustedIssuersRegistry.setAttributeMetadata(
                        ctx.aliceDid,
                        IssuerType.TAO,
                        randomBytes32(),
                        ctx.bobDid,
                        rootTao,
                        OTHER_DOMAIN
                    )
                )
                    .to.be.revertedWithCustomError(
                        ctx.trustedIssuersRegistryFacet,
                        'DomainMismatch'
                    )
                    .withArgs(OTHER_DOMAIN, ZeroHash)
            })

            it('GIVEN a legacy chain WHEN it gets a domain from the ROOT_TAO down THEN the TAO can revoke its TI again and the TI takes the domain', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const rootTao = await setRootTao(ctx, ctx.adminDid, TEST_DOMAIN)
                const bobTao = randomBytes32()
                await ctx.trustedIssuersRegistry.setAttributeMetadata(
                    ctx.bobDid,
                    IssuerType.TAO,
                    bobTao,
                    ctx.adminDid,
                    rootTao,
                    TEST_DOMAIN
                )
                const bob = ctx.trustedIssuersRegistry.connect(ctx.bob)
                const aliceTi = randomBytes32()
                await bob.setAttributeMetadata(
                    ctx.aliceDid,
                    IssuerType.TI,
                    aliceTi,
                    ctx.bobDid,
                    bobTao,
                    TEST_DOMAIN
                )
                await clearDomain(ctx, rootTao)
                await clearDomain(ctx, bobTao)
                await clearDomain(ctx, aliceTi)
                const revokeTi = () =>
                    bob.setAttributeMetadata(
                        ctx.aliceDid,
                        IssuerType.REVOKED,
                        aliceTi,
                        ctx.bobDid,
                        bobTao,
                        TEST_DOMAIN
                    )

                // Without a domain in the chain nothing can be done under it
                await expect(revokeTi())
                    .to.be.revertedWithCustomError(
                        ctx.trustedIssuersRegistryFacet,
                        'DomainMismatch'
                    )
                    .withArgs(TEST_DOMAIN, ZeroHash)

                // Migration from the top down: the ROOT_TAO, then the TAO under it
                await ctx.trustedIssuersRegistry.setAttributeMetadata(
                    ctx.adminDid,
                    IssuerType.ROOT_TAO,
                    rootTao,
                    ZeroHash,
                    ZeroHash,
                    TEST_DOMAIN
                )
                await ctx.trustedIssuersRegistry.setAttributeMetadata(
                    ctx.bobDid,
                    IssuerType.TAO,
                    bobTao,
                    ctx.adminDid,
                    rootTao,
                    TEST_DOMAIN
                )

                await expect(revokeTi()).to.not.be.reverted
                const ti =
                    await ctx.trustedIssuersRegistry.getLatestRevisionAttribute(
                        ctx.aliceDid,
                        aliceTi
                    )
                expect(ti.issuerType).to.equal(IssuerType.REVOKED)
                expect(ti.domain).to.equal(TEST_DOMAIN)
            })

            it('GIVEN a legacy TAO WHEN it accredits with a zero domain THEN it fails with InvalidDomain', async () => {
                const ctx = await loadFixture(deployWithDidsFixture)
                const rootTao = await setRootTao(ctx, ctx.bobDid, TEST_DOMAIN)
                await clearDomain(ctx, rootTao)

                await expect(
                    ctx.trustedIssuersRegistry
                        .connect(ctx.bob)
                        .setAttributeMetadata(
                            ctx.aliceDid,
                            IssuerType.TAO,
                            randomBytes32(),
                            ctx.bobDid,
                            rootTao,
                            ZeroHash
                        )
                ).to.be.revertedWithCustomError(
                    ctx.trustedIssuersRegistryFacet,
                    'InvalidDomain'
                )
            })
        })
    })
})
