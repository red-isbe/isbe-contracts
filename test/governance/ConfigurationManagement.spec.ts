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
import { ethers } from 'hardhat'
import { loadFixture } from '@nomicfoundation/hardhat-toolbox/network-helpers'
import {
    IIsbeFactory,
    IEIP2535Introspection,
    ConfigurationManagementFacet,
} from '../../typechain-types'
import { Signer } from 'ethers'
import {
    ACCESS_CONTROL_RESOLVER_KEY,
    ACCESS_CONTROL_DID_RESOLVER_KEY,
    ASSET_EVENT_TRACKER_RESOLVER_KEY,
    DIAMOND_CUT_RESOLVER_KEY,
    DIAMOND_LOUPE_RESOLVER_KEY,
    HASH_TIMESTAMP_RESOLVER_KEY,
    PAUSE_RESOLVER_KEY,
    GOVERNANCE_CONFIGURATION_MANAGER_ROLE,
    RANDOM_HASH_FOR_CONFIGURATION_ID,
    ISBE_CUT_RESOLVER_KEY,
    ISBE_LOUPE_RESOLVER_KEY,
    CONFIGURATION_MANAGEMENT_RESOLVER_KEY,
} from '../../utils/constants'
import { deployGovernance } from '../fixtures/governance'

describe('ConfigurationManagement', function () {
    let admin: Signer
    let isbe: Signer
    let isbeAddress: string
    let nonAdmin: Signer
    let nonAdminAddress: string
    let configurationManagementFacet: ConfigurationManagementFacet
    let isbeFactory: IIsbeFactory

    async function deployFixture() {
        const [adminSigner, isbeSigner, nonAdminSigner] =
            await ethers.getSigners()
        const isbeAddress = await isbeSigner.getAddress()
        const nonAdminAddress = await nonAdminSigner.getAddress()

        const result = await deployGovernance(adminSigner)

        const isbeFactoryInstance = await ethers.getContractAt(
            'IIsbeFactory',
            await result.governanceContract.getAddress()
        )

        const configurationManagementFacetInstance = await ethers.getContractAt(
            'ConfigurationManagementFacet',
            await result.governanceContract.getAddress()
        )

        expect(
            await result.configMgmtFacet.businessIdIntrospection()
        ).to.be.equal(CONFIGURATION_MANAGEMENT_RESOLVER_KEY)

        return {
            admin: adminSigner,
            isbe: isbeSigner,
            nonAdmin: nonAdminSigner,
            isbeAddress,
            nonAdminAddress,
            isbeFactory: isbeFactoryInstance,
            configurationManagementFacet: configurationManagementFacetInstance,
        }
    }

    beforeEach(async () => {
        const contracts = await loadFixture(deployFixture)
        admin = contracts.admin
        isbe = contracts.isbe
        nonAdmin = contracts.nonAdmin
        isbeAddress = contracts.isbeAddress
        nonAdminAddress = contracts.nonAdminAddress
        isbeFactory = contracts.isbeFactory
        configurationManagementFacet = contracts.configurationManagementFacet
    })

    describe('ConfigurationManagement', () => {
        describe('Configure Use Case', () => {
            it('GIVEN deployed isbe factory WHEN try to configure use case without right THEN it fails', async () => {
                await expect(
                    isbeFactory
                        .connect(nonAdmin)
                        .setConfiguration(ethers.ZeroHash, [])
                )
                    .to.be.revertedWithCustomError(
                        configurationManagementFacet,
                        'AccountHasNoRole'
                    )
                    .withArgs(
                        nonAdminAddress,
                        GOVERNANCE_CONFIGURATION_MANAGER_ROLE
                    )
                await expect(
                    isbeFactory
                        .connect(isbe)
                        .setConfiguration(ethers.ZeroHash, [])
                )
                    .to.be.revertedWithCustomError(
                        configurationManagementFacet,
                        'AccountHasNoRole'
                    )
                    .withArgs(
                        isbeAddress,
                        GOVERNANCE_CONFIGURATION_MANAGER_ROLE
                    )
                await expect(
                    isbeFactory
                        .connect(nonAdmin)
                        .setConfiguration(ethers.ZeroHash, [])
                )
                    .to.be.revertedWithCustomError(
                        configurationManagementFacet,
                        'AccountHasNoRole'
                    )
                    .withArgs(
                        nonAdminAddress,
                        GOVERNANCE_CONFIGURATION_MANAGER_ROLE
                    )
            })
            it('GIVEN deployed isbe factory WHEN try to configure use case with empty configurationId THEN it fails', async () => {
                await expect(
                    isbeFactory
                        .connect(admin)
                        .setConfiguration(ethers.ZeroHash, [])
                ).to.be.revertedWithCustomError(
                    configurationManagementFacet,
                    'EmptyBytes32'
                )
            })
            it('GIVEN deployed isbe factory WHEN try to configure use case with Zero facets THEN it fails', async () => {
                await expect(
                    isbeFactory
                        .connect(admin)
                        .setConfiguration(RANDOM_HASH_FOR_CONFIGURATION_ID, [])
                ).to.be.revertedWithCustomError(
                    configurationManagementFacet,
                    'NotEmptyBusinessIds'
                )
            })
            it('GIVEN deployed isbe factory WHEN try to configure use case with Zero businessId THEN it fails', async () => {
                await expect(
                    isbeFactory
                        .connect(admin)
                        .setConfiguration(RANDOM_HASH_FOR_CONFIGURATION_ID, [
                            {
                                businessId: ethers.ZeroHash,
                                version: 0,
                            },
                        ])
                ).to.be.revertedWithCustomError(
                    configurationManagementFacet,
                    'EmptyBytes32'
                )
            })
            it('GIVEN deployed isbe factory WHEN try to configure use case with a default facet THEN it fails', async () => {
                await expect(
                    isbeFactory
                        .connect(admin)
                        .setConfiguration(RANDOM_HASH_FOR_CONFIGURATION_ID, [
                            {
                                businessId: ACCESS_CONTROL_RESOLVER_KEY,
                                version: 0,
                            },
                        ])
                )
                    .to.be.revertedWithCustomError(
                        configurationManagementFacet,
                        'FacetNotPermitted'
                    )
                    .withArgs(ACCESS_CONTROL_RESOLVER_KEY)
                await expect(
                    isbeFactory
                        .connect(admin)
                        .setConfiguration(RANDOM_HASH_FOR_CONFIGURATION_ID, [
                            {
                                businessId: PAUSE_RESOLVER_KEY,
                                version: 0,
                            },
                        ])
                )
                    .to.be.revertedWithCustomError(
                        configurationManagementFacet,
                        'FacetNotPermitted'
                    )
                    .withArgs(PAUSE_RESOLVER_KEY)
                await expect(
                    isbeFactory
                        .connect(admin)
                        .setConfiguration(RANDOM_HASH_FOR_CONFIGURATION_ID, [
                            {
                                businessId: DIAMOND_CUT_RESOLVER_KEY,
                                version: 0,
                            },
                        ])
                )
                    .to.be.revertedWithCustomError(
                        configurationManagementFacet,
                        'FacetNotPermitted'
                    )
                    .withArgs(DIAMOND_CUT_RESOLVER_KEY)
                await expect(
                    isbeFactory
                        .connect(admin)
                        .setConfiguration(RANDOM_HASH_FOR_CONFIGURATION_ID, [
                            {
                                businessId: DIAMOND_LOUPE_RESOLVER_KEY,
                                version: 0,
                            },
                        ])
                )
                    .to.be.revertedWithCustomError(
                        configurationManagementFacet,
                        'FacetNotPermitted'
                    )
                    .withArgs(DIAMOND_LOUPE_RESOLVER_KEY)
            })
            it('GIVEN deployed isbe factory WHEN try to configure use case with non existent businessId THEN it fails', async () => {
                await expect(
                    isbeFactory
                        .connect(admin)
                        .setConfiguration(RANDOM_HASH_FOR_CONFIGURATION_ID, [
                            {
                                businessId: RANDOM_HASH_FOR_CONFIGURATION_ID,
                                version: 0,
                            },
                        ])
                )
                    .to.be.revertedWithCustomError(
                        configurationManagementFacet,
                        'CurrentIdNotRegistered'
                    )
                    .withArgs(RANDOM_HASH_FOR_CONFIGURATION_ID)
            })
            it('GIVEN two facets that share a function selector WHEN configuring a use case with both THEN it fails with DuplicatedSelector', async () => {
                const collisionKey = ethers.id(
                    'isbe.contracts.test.selector.collision.resolver.key'
                )
                const mockFactory = await ethers.getContractFactory(
                    'SelectorCollisionFacetMock'
                )
                await isbeFactory
                    .connect(admin)
                    .deploy(collisionKey, mockFactory.bytecode)
                const businessLogicFactory = await ethers.getContractAt(
                    'IBusinessLogicFactory',
                    await isbeFactory.getAddress()
                )
                const hashTimestampAddress =
                    await businessLogicFactory.getBusinessLogicAddress(
                        HASH_TIMESTAMP_RESOLVER_KEY,
                        0
                    )
                const mockAddress =
                    await businessLogicFactory.getBusinessLogicAddress(
                        collisionKey,
                        0
                    )
                const timestampHashSelector = (
                    await ethers.getContractAt(
                        'IHashTimestamp',
                        hashTimestampAddress
                    )
                ).interface.getFunction('timestampHash')!.selector

                await expect(
                    isbeFactory
                        .connect(admin)
                        .setConfiguration(RANDOM_HASH_FOR_CONFIGURATION_ID, [
                            {
                                businessId: HASH_TIMESTAMP_RESOLVER_KEY,
                                version: 0,
                            },
                            { businessId: collisionKey, version: 0 },
                        ])
                )
                    .to.be.revertedWithCustomError(
                        configurationManagementFacet,
                        'DuplicatedSelector'
                    )
                    .withArgs(
                        timestampHashSelector,
                        hashTimestampAddress,
                        mockAddress
                    )
            })
            it('GIVEN deployed isbe factory WHEN try to configure use case with duplicated businessId THEN it fails', async () => {
                await expect(
                    isbeFactory
                        .connect(admin)
                        .setConfiguration(RANDOM_HASH_FOR_CONFIGURATION_ID, [
                            {
                                businessId: HASH_TIMESTAMP_RESOLVER_KEY,
                                version: 0,
                            },
                            {
                                businessId: HASH_TIMESTAMP_RESOLVER_KEY,
                                version: 1,
                            },
                        ])
                )
                    .to.be.revertedWithCustomError(
                        configurationManagementFacet,
                        'DuplicatedBusinessId'
                    )
                    .withArgs(HASH_TIMESTAMP_RESOLVER_KEY)
            })
            it('GIVEN deployed isbe factory WHEN try to configure use case with duplicated businessId THEN it fails', async () => {
                const businessDatas = [
                    {
                        businessId: HASH_TIMESTAMP_RESOLVER_KEY,
                        version: 0,
                    },
                    {
                        businessId: ASSET_EVENT_TRACKER_RESOLVER_KEY,
                        version: 0,
                    },
                ]
                expect(
                    await isbeFactory
                        .connect(admin)
                        .setConfiguration(
                            RANDOM_HASH_FOR_CONFIGURATION_ID,
                            businessDatas
                        )
                )
                    .to.emit(configurationManagementFacet, 'UseCaseConfigured')
                    .withArgs(
                        RANDOM_HASH_FOR_CONFIGURATION_ID,
                        businessDatas,
                        1
                    )
                businessDatas.push(
                    ...[
                        {
                            businessId: ACCESS_CONTROL_DID_RESOLVER_KEY,
                            version: 0,
                        },
                        {
                            businessId: ACCESS_CONTROL_RESOLVER_KEY,
                            version: 0,
                        },
                        {
                            businessId: PAUSE_RESOLVER_KEY,
                            version: 0,
                        },
                        {
                            businessId: ISBE_CUT_RESOLVER_KEY,
                            version: 0,
                        },
                        {
                            businessId: ISBE_LOUPE_RESOLVER_KEY,
                            version: 0,
                        },
                    ]
                )
                for (const version of [0, 1]) {
                    const storedBusinessDatas =
                        await isbeFactory.getConfiguration(
                            RANDOM_HASH_FOR_CONFIGURATION_ID,
                            version
                        )
                    expect(storedBusinessDatas.length).to.be.equal(
                        businessDatas.length
                    )
                    for (const index in storedBusinessDatas) {
                        expect(
                            storedBusinessDatas[index].businessId
                        ).to.be.deep.equal(businessDatas[index].businessId)
                        expect(
                            storedBusinessDatas[index].version
                        ).to.be.deep.equal(businessDatas[index].version)
                    }
                }
                expect(
                    await isbeFactory.getConfiguration(
                        RANDOM_HASH_FOR_CONFIGURATION_ID,
                        2
                    )
                ).to.be.deep.equal([])
                const facets = await isbeFactory.facets(
                    RANDOM_HASH_FOR_CONFIGURATION_ID,
                    0
                )
                expect(facets.length).to.be.equal(businessDatas.length)
                let instrospection: IEIP2535Introspection
                const facetAddresses: string[] = []
                for (const index in facets) {
                    instrospection = await ethers.getContractAt(
                        'IEIP2535Introspection',
                        facets[index].facetAddress
                    )
                    expect(
                        await instrospection.businessIdIntrospection()
                    ).to.be.equal(businessDatas[index].businessId)
                    const selectors =
                        await instrospection.selectorsIntrospection()
                    expect(facets[index].functionSelectors).to.be.deep.equal(
                        selectors
                    )
                    expect(
                        await isbeFactory.facetFunctionSelectors(
                            RANDOM_HASH_FOR_CONFIGURATION_ID,
                            0,
                            facets[index].facetAddress
                        )
                    ).to.be.deep.equal(selectors)
                    expect(
                        await isbeFactory.facetFunctionSelectors(
                            RANDOM_HASH_FOR_CONFIGURATION_ID,
                            1,
                            facets[index].facetAddress
                        )
                    ).to.be.deep.equal(selectors)
                    expect(
                        await isbeFactory.facetFunctionSelectors(
                            RANDOM_HASH_FOR_CONFIGURATION_ID,
                            2,
                            facets[index].facetAddress
                        )
                    ).to.be.deep.equal([])
                    for (const selector of selectors) {
                        expect(
                            await isbeFactory.facetAddress(
                                RANDOM_HASH_FOR_CONFIGURATION_ID,
                                0,
                                selector
                            )
                        ).to.be.equal(facets[index].facetAddress)
                        expect(
                            await isbeFactory.facetAddress(
                                RANDOM_HASH_FOR_CONFIGURATION_ID,
                                1,
                                selector
                            )
                        ).to.be.equal(facets[index].facetAddress)
                        expect(
                            await isbeFactory.facetAddress(
                                RANDOM_HASH_FOR_CONFIGURATION_ID,
                                2,
                                selector
                            )
                        ).to.be.equal(ethers.ZeroAddress)
                    }
                    const interfaces =
                        await instrospection.interfacesIntrospection()
                    for (const current of interfaces) {
                        expect(
                            await isbeFactory.facetSupportsInterface(
                                RANDOM_HASH_FOR_CONFIGURATION_ID,
                                0,
                                current
                            )
                        ).to.be.true
                        expect(
                            await isbeFactory.facetSupportsInterface(
                                RANDOM_HASH_FOR_CONFIGURATION_ID,
                                1,
                                current
                            )
                        ).to.be.true
                        expect(
                            await isbeFactory.facetSupportsInterface(
                                RANDOM_HASH_FOR_CONFIGURATION_ID,
                                2,
                                current
                            )
                        ).to.be.false
                    }
                    facetAddresses.push(facets[index].facetAddress)
                }
                expect(
                    await isbeFactory.facetAddresses(
                        RANDOM_HASH_FOR_CONFIGURATION_ID,
                        0
                    )
                ).to.be.deep.equal(facetAddresses)
                expect(
                    await isbeFactory.facetAddresses(
                        RANDOM_HASH_FOR_CONFIGURATION_ID,
                        1
                    )
                ).to.be.deep.equal(facetAddresses)
                expect(
                    await isbeFactory.facetAddresses(
                        RANDOM_HASH_FOR_CONFIGURATION_ID,
                        2
                    )
                ).to.be.deep.equal([])
                await expect(
                    isbeFactory.checkConfiguration(
                        RANDOM_HASH_FOR_CONFIGURATION_ID,
                        3
                    )
                )
                    .to.be.revertedWithCustomError(
                        isbeFactory,
                        'InvalidConfiguration'
                    )
                    .withArgs(RANDOM_HASH_FOR_CONFIGURATION_ID, 3)
            })
        })

        describe('Facet version routing', () => {
            const PINNED_CONFIGURATION_ID = ethers.id('PINNED_FACET_VERSION')

            async function publishHashTimestamp(): Promise<string> {
                const facetFactory =
                    await ethers.getContractFactory('HashTimestampFacet')
                await (
                    await isbeFactory
                        .connect(admin)
                        .deploy(
                            HASH_TIMESTAMP_RESOLVER_KEY,
                            facetFactory.bytecode
                        )
                ).wait()
                const versions = await isbeFactory.getBusinessLogicVersions(
                    HASH_TIMESTAMP_RESOLVER_KEY
                )
                return versions[versions.length - 1]
            }

            async function firstSelectorOf(facet: string): Promise<string> {
                const introspection = (await ethers.getContractAt(
                    'IEIP2535Introspection',
                    facet
                )) as IEIP2535Introspection
                return (await introspection.selectorsIntrospection())[0]
            }

            it('GIVEN a facet published in v1 and v2 WHEN a configuration asks for v1 THEN its selectors route to v1', async () => {
                const v1 = await isbeFactory.getBusinessLogicAddress(
                    HASH_TIMESTAMP_RESOLVER_KEY,
                    1
                )
                const v2 = await publishHashTimestamp()
                expect(v2).to.not.equal(v1)

                await isbeFactory
                    .connect(admin)
                    .setConfiguration(PINNED_CONFIGURATION_ID, [
                        { businessId: HASH_TIMESTAMP_RESOLVER_KEY, version: 1 },
                    ])

                const selector = await firstSelectorOf(v1)
                expect(
                    await isbeFactory.facetAddress(
                        PINNED_CONFIGURATION_ID,
                        1,
                        selector
                    )
                ).to.equal(v1)
                const facetAddresses = await isbeFactory.facetAddresses(
                    PINNED_CONFIGURATION_ID,
                    1
                )
                expect(facetAddresses).to.include(v1)
                expect(facetAddresses).to.not.include(v2)
            })

            it('GIVEN a facet published in v1 and v2 WHEN a configuration asks for version 0 THEN its selectors route to the latest version', async () => {
                const v2 = await publishHashTimestamp()

                await isbeFactory
                    .connect(admin)
                    .setConfiguration(PINNED_CONFIGURATION_ID, [
                        { businessId: HASH_TIMESTAMP_RESOLVER_KEY, version: 0 },
                    ])

                expect(
                    await isbeFactory.facetAddress(
                        PINNED_CONFIGURATION_ID,
                        1,
                        await firstSelectorOf(v2)
                    )
                ).to.equal(v2)
            })

            it('GIVEN a configuration pinned to v1 WHEN a new facet version is published THEN its selectors still route to v1', async () => {
                const v1 = await isbeFactory.getBusinessLogicAddress(
                    HASH_TIMESTAMP_RESOLVER_KEY,
                    1
                )
                await publishHashTimestamp()
                await isbeFactory
                    .connect(admin)
                    .setConfiguration(PINNED_CONFIGURATION_ID, [
                        { businessId: HASH_TIMESTAMP_RESOLVER_KEY, version: 1 },
                    ])

                const v3 = await publishHashTimestamp()
                expect(v3).to.not.equal(v1)

                expect(
                    await isbeFactory.facetAddress(
                        PINNED_CONFIGURATION_ID,
                        1,
                        await firstSelectorOf(v1)
                    )
                ).to.equal(v1)
            })
        })
    })
})
