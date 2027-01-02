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
import { ethers, network } from 'hardhat'
import { loadFixture, time } from '@nomicfoundation/hardhat-network-helpers'
import { getEvent } from '../scripts/utils/getEvent'
import { deployGovernance } from './fixtures/governance'

const KEY = ethers.id('isbe.contracts.domains.registry.resolver.key')
const ROLE = ethers.id('isbe.contracts.role.domains.registry')
const CONFIG = ethers.id('isbe.contracts.configuration.domains.registry.test')
const DOMAIN = 'Example.org'
const DID = ethers.id('did:example:Alice')

async function registryFixture() {
    const [admin, operator, reader] = await ethers.getSigners()
    const gov = await deployGovernance(admin)
    const factory = await ethers.getContractAt(
        'IIsbeFactory',
        await gov.accessControlGovernance!.getAddress()
    )
    const facet = await ethers.getContractFactory('DomainsRegistryFacet')
    await factory.deploy(KEY, facet.bytecode)
    await factory.setConfiguration(CONFIG, [{ businessId: KEY, version: 1 }])
    const tx = await factory.deployUseCase(CONFIG, 1, [], false, [], [])
    const { proxy } = (await getEvent('UseCaseDeployed', tx, factory)).args
    const access = await ethers.getContractAt(
        'AccessControlFacet',
        proxy,
        admin
    )
    await access.grantRole(ROLE, operator.address)
    const registry = await ethers.getContractAt(
        'DomainsRegistryFacet',
        proxy,
        operator
    )
    return { registry, access, factory, proxy, operator, reader }
}

describe('DomainsRegistry', function () {
    it('starts empty and rejects future queries even for unknown identifiers', async function () {
        const { registry, reader } = await loadFixture(registryFixture)
        const view = registry.connect(reader)
        expect(await view.getDomains(1, 100)).to.deep.equal([
            [],
            0n,
            0n,
            1n,
            0n,
        ])
        expect((await view.getControllers(DOMAIN, 1, 100)).items).to.deep.equal(
            []
        )
        expect(await view.getControllersAt(DOMAIN, 0)).to.deep.equal([])
        expect(await view.isController(DOMAIN, DID)).to.equal(false)
        expect(await view.isControllerAt(DOMAIN, DID, 0)).to.equal(false)
        const future = (await time.latest()) + 1
        for (const query of [
            () => view.getControllersAt(DOMAIN, future),
            () => view.isControllerAt(DOMAIN, DID, future),
        ]) {
            await expect(query())
                .to.be.revertedWithCustomError(view, 'FutureTimestamp')
                .withArgs(future)
        }
    })

    it('requires the registry role even for the controller and enforces revocation', async function () {
        const { registry, access, reader, operator } =
            await loadFixture(registryFixture)
        const subject = ethers.id('did:pkh:' + reader.address)
        await registry.addController(DOMAIN, subject)
        const unauthorized = registry.connect(reader)
        for (const write of [
            () => unauthorized.addController(DOMAIN, DID),
            () => unauthorized.removeController(DOMAIN, subject),
        ]) {
            await expect(write())
                .to.be.revertedWithCustomError(access, 'AccountHasNoRole')
                .withArgs(reader.address, ROLE)
        }
        await access.revokeRole(ROLE, operator.address)
        await expect(registry.removeController(DOMAIN, subject))
            .to.be.revertedWithCustomError(access, 'AccountHasNoRole')
            .withArgs(operator.address, ROLE)
        expect(
            (await unauthorized.getControllers(DOMAIN, 1, 100)).items
        ).to.deep.equal([subject])
    })

    it('blocks both writes while paused, preserves public reads and resumes writes', async function () {
        const { registry, reader, factory, proxy } =
            await loadFixture(registryFixture)
        await registry.addController(DOMAIN, DID)
        await factory.pauseIsbe(proxy)
        await expect(
            registry.addController(DOMAIN, ethers.id('did:example:other'))
        ).to.be.revertedWithCustomError(registry, 'IsPaused')
        await expect(
            registry.removeController(DOMAIN, DID)
        ).to.be.revertedWithCustomError(registry, 'IsPaused')
        expect(
            (await registry.connect(reader).getControllers(DOMAIN, 1, 100))
                .items
        ).to.deep.equal([DID])
        await factory.unpauseIsbe(proxy)
        await registry.removeController(DOMAIN, DID)
        expect(await registry.isController(DOMAIN, DID)).to.equal(false)
    })

    it('rejects empty identifiers, duplicate additions and removals of inactive associations', async function () {
        const { registry } = await loadFixture(registryFixture)
        for (const [domain, did, error] of [
            ['', DID, 'EmptyString'],
            [DOMAIN, ethers.ZeroHash, 'EmptyBytes32'],
        ]) {
            await expect(
                registry.addController(domain, did)
            ).to.be.revertedWithCustomError(registry, error)
            await expect(
                registry.removeController(domain, did)
            ).to.be.revertedWithCustomError(registry, error)
        }
        await expect(registry.removeController(DOMAIN, DID))
            .to.be.revertedWithCustomError(registry, 'ControllerNotActive')
            .withArgs(DOMAIN, DID)
        expect(await registry.getDomains(1, 10)).to.deep.equal([
            [],
            0n,
            0n,
            1n,
            0n,
        ])
        await registry.addController(DOMAIN, DID)
        await expect(registry.addController(DOMAIN, DID))
            .to.be.revertedWithCustomError(registry, 'ControllerAlreadyActive')
            .withArgs(DOMAIN, DID)
        await registry.removeController(DOMAIN, DID)
        await expect(registry.removeController(DOMAIN, DID))
            .to.be.revertedWithCustomError(registry, 'ControllerNotActive')
            .withArgs(DOMAIN, DID)
        expect(
            (await registry.getControllers(DOMAIN, 1, 100)).items
        ).to.deep.equal([])
    })

    it('paginates original identifiers in order and includes domains with no active controller', async function () {
        const { registry } = await loadFixture(registryFixture)
        const domains = [DOMAIN, DOMAIN.toLowerCase(), ' ' + DOMAIN + ' ']
        for (const domain of domains) await registry.addController(domain, DID)
        await registry.removeController(domains[0], DID)
        expect(await registry.getDomains(1, 100)).to.deep.equal([
            domains,
            3n,
            3n,
            1n,
            1n,
        ])
        expect(await registry.getDomains(1, 2)).to.deep.equal([
            domains.slice(0, 2),
            3n,
            2n,
            1n,
            2n,
        ])
        expect(await registry.getDomains(2, 2)).to.deep.equal([
            domains.slice(2),
            3n,
            1n,
            1n,
            2n,
        ])
        for (const page of [3n, ethers.MaxUint256])
            expect(await registry.getDomains(page, 2)).to.deep.equal([
                [],
                3n,
                0n,
                page - 1n,
                2n,
            ])
        for (const size of [0n, 101n, ethers.MaxUint256])
            await expect(registry.getDomains(1, size))
                .to.be.revertedWithCustomError(registry, 'InvalidPageSize')
                .withArgs(size)
    })

    it('paginates only active controllers in first-association order', async function () {
        const { registry } = await loadFixture(registryFixture)
        const second = ethers.id('second')
        const third = ethers.id('third')
        for (const did of [DID, second, third])
            await registry.addController(DOMAIN, did)
        await registry.removeController(DOMAIN, second)
        expect(await registry.getControllers(DOMAIN, 1, 1)).to.deep.equal([
            [DID],
            2n,
            1n,
            1n,
            2n,
        ])
        expect(await registry.getControllers(DOMAIN, 2, 1)).to.deep.equal([
            [third],
            2n,
            1n,
            1n,
            2n,
        ])
        expect(await registry.getControllers(DOMAIN, 3, 1)).to.deep.equal([
            [],
            2n,
            0n,
            2n,
            2n,
        ])
        await expect(
            registry.getControllers(DOMAIN, 1, 0)
        ).to.be.revertedWithCustomError(registry, 'InvalidPageSize')
    })

    it('retains independent half-open histories and first-association order across reactivation', async function () {
        const { registry, operator } = await loadFixture(registryFixture)
        const start = (await time.latest()) + 10
        const second = ethers.id('did:example:alice')
        await time.setNextBlockTimestamp(start)
        await expect(registry.addController(DOMAIN, DID))
            .to.emit(registry, 'ControllerAdded')
            .withArgs(DOMAIN, DID, start, operator.address)
        await registry.addController(DOMAIN, second)
        await registry.addController('other', DID)
        const end = start + 10
        await time.setNextBlockTimestamp(end)
        await expect(registry.removeController(DOMAIN, DID))
            .to.emit(registry, 'ControllerRemoved')
            .withArgs(DOMAIN, DID, end, operator.address)
        expect(await registry.isController('other', DID)).to.equal(true)
        expect(
            (await registry.getControllers(DOMAIN, 1, 100)).items
        ).to.deep.equal([second])
        await time.setNextBlockTimestamp(end + 10)
        await registry.addController(DOMAIN, DID)
        for (const [timestamp, expected] of [
            [start - 1, []],
            [start, [DID]],
            [end - 1, [DID, second]],
            [end, [second]],
            [end + 9, [second]],
            [end + 10, [DID, second]],
        ] as const) {
            expect(
                await registry.getControllersAt(DOMAIN, timestamp)
            ).to.deep.equal(expected)
            expect(
                await registry.isControllerAt(DOMAIN, DID, timestamp)
            ).to.equal(expected.some((id) => id === DID))
        }
        expect(
            (await registry.getControllers(DOMAIN, 1, 100)).items
        ).to.deep.equal([DID, second])
        expect(await registry.getDomains(1, 100)).to.deep.equal([
            [DOMAIN, 'other'],
            2n,
            2n,
            1n,
            1n,
        ])
    })

    it('uses the final state of a block for equal starts and zero-duration periods', async function () {
        const { registry, operator } = await loadFixture(registryFixture)
        const timestamp = (await time.latest()) + 10
        const temporary = ethers.id('did:example:temporary')
        let nonce = await operator.getNonce()
        const overrides = () => ({ nonce: nonce++, gasLimit: 700000n })
        await network.provider.send('evm_setAutomine', [false])
        try {
            const txs = [
                await registry.addController(DOMAIN, DID, overrides()),
                await registry.removeController(DOMAIN, DID, overrides()),
                await registry.addController(DOMAIN, DID, overrides()),
                await registry.addController(DOMAIN, temporary, overrides()),
                await registry.removeController(DOMAIN, temporary, overrides()),
            ]
            await time.setNextBlockTimestamp(timestamp)
            await network.provider.send('evm_mine')
            const block = await ethers.provider.getBlock('latest')
            expect(block!.transactions).to.include.members(
                txs.map((tx) => tx.hash)
            )
            for (const tx of txs) expect((await tx.wait())!.status).to.equal(1)
        } finally {
            await network.provider.send('evm_setAutomine', [true])
        }
        expect(
            await registry.getControllersAt(DOMAIN, timestamp - 1)
        ).to.deep.equal([])
        expect(await registry.isControllerAt(DOMAIN, DID, timestamp)).to.equal(
            true
        )
        expect(
            await registry.isControllerAt(DOMAIN, temporary, timestamp)
        ).to.equal(false)
        expect(
            await registry.getControllersAt(DOMAIN, timestamp)
        ).to.deep.equal([DID])
    })
})
