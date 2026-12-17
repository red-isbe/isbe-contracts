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
import { getAddress, id } from 'ethers'
import {
    type Routing,
    checkNetworkIdentity,
    checkUpgradePolicy,
    diffRoles,
    diffRouting,
    diffSelectorMaps,
} from '../../scripts/isbeProxy/upgradeSafety'

/**
 * The pure part of the setIsbeProxyConfiguration safety checks (ISBEMAIN-282), with
 * routings no real configuration produces: interfaces that change alone, selectors that
 * appear, disappear or move between business ids.
 */

const PROOF = id('isbe.contracts.evidence.registry.resolver.key')
const PAUSE = id('pause business id')
const OTHER = id('another use case')
const address = (n: number) =>
    getAddress(`0x${n.toString(16).padStart(40, '0')}`)
const ORIGINAL = address(1)
const PROOF_FACET = address(2)
const PAUSE_FACET = address(3)
const NEW_PAUSE = address(4)
const OTHER_FACET = address(5)

function routing(
    facets: {
        address: string
        businessId: string
        selectors: string[]
        interfaces?: string[]
    }[]
): Routing {
    const selectors: Record<string, string> = {}
    for (const f of facets)
        for (const s of f.selectors) selectors[s] = f.address
    return {
        selectors,
        facets: facets.map((f) => ({ interfaces: [], ...f })),
    }
}

const current = routing([
    {
        address: ORIGINAL,
        businessId: PROOF,
        selectors: ['0x11111111', '0x22222222'],
    },
    { address: PAUSE_FACET, businessId: PAUSE, selectors: ['0x33333333'] },
])
const proofOnly = routing([
    {
        address: PROOF_FACET,
        businessId: PROOF,
        selectors: ['0x11111111', '0x22222222'],
    },
    { address: PAUSE_FACET, businessId: PAUSE, selectors: ['0x33333333'] },
])
const supported = { '0xd46be940': true }

describe('setIsbeProxyConfiguration safety checks (pure)', () => {
    it('GIVEN only the Proof facet changes WHEN checked against the Proof policy THEN there is no violation', () => {
        const diff = diffRouting(current, proofOnly, supported, supported)
        expect(
            diff.changed.map((c) => [c.selector, c.from, c.to])
        ).to.deep.equal([
            ['0x11111111', ORIGINAL, PROOF_FACET],
            ['0x22222222', ORIGINAL, PROOF_FACET],
        ])
        expect(
            checkUpgradePolicy(proofOnly, diff, {
                allowedBusinessIds: [PROOF],
                expectedFacet: PROOF_FACET,
            })
        ).to.deep.equal([])
    })

    it('GIVEN an unrelated facet changes too WHEN checked THEN names each of its selectors', () => {
        const target = routing([
            {
                address: PROOF_FACET,
                businessId: PROOF,
                selectors: ['0x11111111', '0x22222222'],
            },
            {
                address: NEW_PAUSE,
                businessId: PAUSE,
                selectors: ['0x33333333'],
            },
        ])
        const violations = checkUpgradePolicy(
            target,
            diffRouting(current, target, supported, supported),
            { allowedBusinessIds: [PROOF] }
        )
        expect(violations).to.have.length(1)
        expect(violations[0]).to.match(
            /0x33333333 of business id .* not allowed to change/
        )
    })

    it('GIVEN selectors added, removed or moved to another business id WHEN checked THEN each is a violation', () => {
        const target = routing([
            {
                address: PROOF_FACET,
                businessId: PROOF,
                selectors: ['0x11111111'],
            },
            {
                address: OTHER_FACET,
                businessId: OTHER,
                selectors: ['0x22222222', '0x44444444'],
            },
            { address: PAUSE_FACET, businessId: PAUSE, selectors: [] },
        ])
        const diff = diffRouting(current, target, supported, supported)
        expect(diff.added.map((c) => c.selector)).to.deep.equal(['0x44444444'])
        expect(diff.removed.map((c) => c.selector)).to.deep.equal([
            '0x33333333',
        ])
        const violations = checkUpgradePolicy(target, diff, {
            allowedBusinessIds: [PROOF, OTHER],
        })
        expect(violations.join('\n')).to.match(/0x44444444 added/)
        expect(violations.join('\n')).to.match(/0x33333333 removed/)
        expect(violations.join('\n')).to.match(
            /0x22222222 moves to another business id/
        )
    })

    it('GIVEN the same routing but an interface that changes WHEN checked THEN the interface change is a violation', () => {
        const diff = diffRouting(current, proofOnly, supported, {
            '0xd46be940': false,
            '0x12345678': true,
        })
        expect(diff.interfaces).to.deep.equal([
            { interfaceId: '0x12345678', from: false, to: true },
            { interfaceId: '0xd46be940', from: true, to: false },
        ])
        expect(
            checkUpgradePolicy(proofOnly, diff, { allowedBusinessIds: [PROOF] })
        ).to.deep.equal([
            'interface 0x12345678 becomes supported',
            'interface 0xd46be940 is no longer supported',
        ])
    })

    it('GIVEN an expected facet WHEN it is absent, of another business id or shares the business id THEN each is a violation', () => {
        const diff = diffRouting(current, proofOnly, supported, supported)
        expect(
            checkUpgradePolicy(proofOnly, diff, {
                allowedBusinessIds: [PROOF],
                expectedFacet: OTHER_FACET,
            })
        ).to.deep.equal([
            `expected facet ${OTHER_FACET} is not in the target configuration`,
        ])
        expect(
            checkUpgradePolicy(proofOnly, diff, {
                allowedBusinessIds: [PROOF],
                expectedFacet: PAUSE_FACET,
            })[0]
        ).to.match(/has business id .* which is not allowed to change/)
        const split = routing([
            {
                address: PROOF_FACET,
                businessId: PROOF,
                selectors: ['0x11111111'],
            },
            {
                address: OTHER_FACET,
                businessId: PROOF,
                selectors: ['0x22222222'],
            },
            {
                address: PAUSE_FACET,
                businessId: PAUSE,
                selectors: ['0x33333333'],
            },
        ])
        expect(
            checkUpgradePolicy(
                split,
                diffRouting(current, split, supported, supported),
                { allowedBusinessIds: [PROOF], expectedFacet: PROOF_FACET }
            )
        ).to.deep.equal([
            `business id ${PROOF} is served by ${OTHER_FACET} as well as the expected facet ${PROOF_FACET}`,
        ])
    })

    it('GIVEN role snapshots WHEN members are added or removed THEN both are reported, only for the baseline roles', () => {
        const role = id('role')
        expect(
            diffRoles(
                { [role]: [ORIGINAL, PROOF_FACET] },
                {
                    [role]: [PROOF_FACET, OTHER_FACET],
                    [id('extra')]: [PAUSE_FACET],
                }
            )
        ).to.deep.equal([
            `role ${role}: added ${OTHER_FACET}`,
            `role ${role}: removed ${ORIGINAL}`,
        ])
        expect(
            diffRoles({ [role]: [ORIGINAL] }, { [role]: [ORIGINAL] })
        ).to.deep.equal([])
    })

    it('GIVEN selector maps WHEN a selector is routed elsewhere or missing THEN each difference is listed', () => {
        expect(
            diffSelectorMaps(
                { '0x11111111': ORIGINAL, '0x22222222': ORIGINAL },
                { '0x11111111': ORIGINAL, '0x33333333': PAUSE_FACET }
            )
        ).to.deep.equal([
            `selector 0x22222222: expected ${ORIGINAL}, routed to none`,
            `selector 0x33333333: expected none, routed to ${PAUSE_FACET}`,
        ])
    })

    it('GIVEN a network identity WHEN the chain id or genesis differs THEN rejects, and accepts the genesis in any case', () => {
        const actual = {
            chainId: 1001n,
            genesisHash: id('first network'),
            blockNumber: 1,
        }
        expect(() => checkNetworkIdentity(actual, 1002n)).to.throw(
            /chain id 1001/
        )
        expect(() =>
            checkNetworkIdentity(actual, 1001n, id('second network'))
        ).to.throw(/genesis/)
        expect(() =>
            checkNetworkIdentity(
                actual,
                1001n,
                id('first network').toUpperCase().replace('0X', '0x')
            )
        ).not.to.throw()
    })
})
