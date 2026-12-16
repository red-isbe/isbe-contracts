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
import { Contract, ZeroHash, getAddress, type Provider } from 'ethers'

/**
 * Read-only checks around IsbeCutFacet.setIsbeProxyConfiguration
 * (docs/deployments/Proof-Upgrade-Procedure.md). Everything here reads; nothing sends.
 *
 * A configuration version routes each selector to a facet snapshotted when it was
 * registered (ConfigurationManagement._setConfiguration). Comparing what the proxy runs
 * now with what the target configuration routes is the only reliable way to know what a
 * switch changes: getConfiguration reports the business versions that were *requested*,
 * not the facets that were snapshotted (see section 1 of the runbook).
 */

export const DEFAULT_ADMIN_ROLE = ZeroHash
export const CONFIGURATION_MANAGER_ROLE =
    '0xdc4b85a1ab8a3dbc4b47e1626cb620f2a5a5e4753d049a2d71f76e2cf26b1e0b'

const FACETS = 'tuple(address facetAddress, bytes4[] functionSelectors)[]'
const PROXY_ABI = [
    `function facets() view returns (${FACETS})`,
    'function supportsInterface(bytes4 interfaceId) view returns (bool)',
    'function paused() view returns (bool)',
    'function hasRole(bytes32 role, address account) view returns (bool)',
    'function getRoleMembersCount(bytes32 role) view returns (uint256)',
    'function getRoleMembers(bytes32 role, uint256 pageIndex, uint256 pageLength) view returns (address[])',
]
const CONFIGURATION_MANAGEMENT_ABI = [
    `function facets(bytes32 configurationId, uint256 version) view returns (${FACETS})`,
    'function facetSupportsInterface(bytes32 configurationId, uint256 version, bytes4 interfaceId) view returns (bool)',
    'function checkConfiguration(bytes32 configurationId, uint256 version) view',
]
const INTROSPECTION_ABI = [
    'function businessIdIntrospection() view returns (bytes32)',
    'function interfacesIntrospection() view returns (bytes4[])',
]

const ROLE_PAGE_LENGTH = 100n

export interface FacetInfo {
    address: string
    /** businessIdIntrospection() of the facet */
    businessId: string
    selectors: string[]
    /** interfacesIntrospection() of the facet */
    interfaces: string[]
}

export interface Routing {
    /** selector → facet, for every selector served */
    selectors: Record<string, string>
    facets: FacetInfo[]
}

export interface RouteChange {
    selector: string
    from?: string
    fromBusinessId?: string
    to?: string
    toBusinessId?: string
}

export interface InterfaceChange {
    interfaceId: string
    from: boolean
    to: boolean
}

export interface UpgradeDiff {
    /** Selectors served by another facet in the target */
    changed: RouteChange[]
    /** Selectors only the target serves */
    added: RouteChange[]
    /** Selectors only the current configuration serves */
    removed: RouteChange[]
    interfaces: InterfaceChange[]
}

export interface UpgradePolicy {
    /**
     * Business ids whose facets may change. Every other selector must stay on the same
     * facet; no selector may be added or removed; no interface may change.
     */
    allowedBusinessIds: string[]
    /**
     * When given, every selector of the allowed business ids must be served by this
     * facet in the target: the address the business logic deployment produced.
     */
    expectedFacet?: string
}

export interface NetworkIdentity {
    chainId: bigint
    /** Hash of block 0: environments can share a chain id, not a genesis. */
    genesisHash: string
    blockNumber: number
}

const lower = (value: string) => value.toLowerCase()

export async function readNetworkIdentity(
    provider: Provider
): Promise<NetworkIdentity> {
    const [network, genesis, blockNumber] = await Promise.all([
        provider.getNetwork(),
        provider.getBlock(0),
        provider.getBlockNumber(),
    ])
    if (!genesis?.hash) throw new Error('Cannot read block 0 from the network')
    return {
        chainId: network.chainId,
        genesisHash: lower(genesis.hash),
        blockNumber,
    }
}

/** Throws unless the provider is on the expected network. */
export function checkNetworkIdentity(
    actual: NetworkIdentity,
    expectedChainId: bigint,
    expectedGenesisHash?: string
): void {
    if (actual.chainId !== expectedChainId)
        throw new Error(
            `Wrong network: chain id ${actual.chainId}, expected ${expectedChainId}`
        )
    if (
        expectedGenesisHash !== undefined &&
        actual.genesisHash !== lower(expectedGenesisHash)
    )
        throw new Error(
            `Wrong network: genesis ${actual.genesisHash}, expected ${lower(expectedGenesisHash)}`
        )
}

function toRouting(
    facets: { facetAddress: string; functionSelectors: string[] }[],
    introspected: Map<string, { businessId: string; interfaces: string[] }>
): Routing {
    const selectors: Record<string, string> = {}
    const infos: FacetInfo[] = []
    for (const facet of facets) {
        const address = getAddress(facet.facetAddress)
        const own = facet.functionSelectors.map(lower)
        for (const selector of own) selectors[selector] = address
        const meta = introspected.get(address)!
        infos.push({ address, selectors: own, ...meta })
    }
    return { selectors, facets: infos }
}

async function introspect(
    provider: Provider,
    addresses: string[],
    cache = new Map<string, { businessId: string; interfaces: string[] }>()
) {
    for (const address of addresses) {
        if (cache.has(address)) continue
        const facet = new Contract(address, INTROSPECTION_ABI, provider)
        const [businessId, interfaces] = await Promise.all([
            facet.getFunction('businessIdIntrospection')() as Promise<string>,
            facet.getFunction('interfacesIntrospection')() as Promise<string[]>,
        ])
        cache.set(address, {
            businessId: lower(businessId),
            interfaces: [...interfaces].map(lower),
        })
    }
    return cache
}

type RawFacets = { facetAddress: string; functionSelectors: string[] }[]

function plainFacets(raw: unknown): RawFacets {
    return (raw as RawFacets).map((facet) => ({
        facetAddress: facet.facetAddress,
        functionSelectors: [...facet.functionSelectors],
    }))
}

/** What a configuration version routes, as ConfigurationManagement resolves it (0 = latest). */
export async function readConfigurationRouting(
    provider: Provider,
    configurationManagement: string,
    configurationId: string,
    version: bigint,
    cache?: Map<string, { businessId: string; interfaces: string[] }>
): Promise<Routing> {
    const cm = new Contract(
        configurationManagement,
        CONFIGURATION_MANAGEMENT_ABI,
        provider
    )
    const facets = plainFacets(
        await cm.getFunction('facets')(configurationId, version)
    )
    const introspected = await introspect(
        provider,
        facets.map((f) => getAddress(f.facetAddress)),
        cache
    )
    return toRouting(facets, introspected)
}

/** What the proxy routes right now, through its own IsbeLoupeFacet. */
export async function readProxyRouting(
    provider: Provider,
    proxy: string,
    cache?: Map<string, { businessId: string; interfaces: string[] }>
): Promise<Routing> {
    const facets = plainFacets(
        await new Contract(proxy, PROXY_ABI, provider).getFunction('facets')()
    )
    const introspected = await introspect(
        provider,
        facets.map((f) => getAddress(f.facetAddress)),
        cache
    )
    return toRouting(facets, introspected)
}

/** Every interface id any facet of the given routings declares. */
export function declaredInterfaces(...routings: Routing[]): string[] {
    return [
        ...new Set(
            routings.flatMap((r) => r.facets.flatMap((f) => f.interfaces))
        ),
    ].sort()
}

export async function readConfigurationInterfaces(
    provider: Provider,
    configurationManagement: string,
    configurationId: string,
    version: bigint,
    interfaceIds: string[]
): Promise<Record<string, boolean>> {
    const cm = new Contract(
        configurationManagement,
        CONFIGURATION_MANAGEMENT_ABI,
        provider
    )
    const out: Record<string, boolean> = {}
    for (const interfaceId of interfaceIds)
        out[interfaceId] = (await cm.getFunction('facetSupportsInterface')(
            configurationId,
            version,
            interfaceId
        )) as boolean
    return out
}

export async function readProxyInterfaces(
    provider: Provider,
    proxy: string,
    interfaceIds: string[]
): Promise<Record<string, boolean>> {
    const contract = new Contract(proxy, PROXY_ABI, provider)
    const out: Record<string, boolean> = {}
    for (const interfaceId of interfaceIds)
        out[interfaceId] = (await contract.getFunction('supportsInterface')(
            interfaceId
        )) as boolean
    return out
}

/** Members of each role, checksummed and sorted, so snapshots compare as equal. */
export async function readRoleMembers(
    provider: Provider,
    proxy: string,
    roles: string[]
): Promise<Record<string, string[]>> {
    const contract = new Contract(proxy, PROXY_ABI, provider)
    const out: Record<string, string[]> = {}
    for (const role of [...new Set(roles.map(lower))]) {
        const count = (await contract.getFunction('getRoleMembersCount')(
            role
        )) as bigint
        const members: string[] = []
        for (let page = 0n; page * ROLE_PAGE_LENGTH < count; page++)
            members.push(
                ...((await contract.getFunction('getRoleMembers')(
                    role,
                    page,
                    ROLE_PAGE_LENGTH
                )) as string[])
            )
        out[role] = members.map((m) => getAddress(m)).sort()
    }
    return out
}

export async function hasRole(
    provider: Provider,
    proxy: string,
    role: string,
    account: string
): Promise<boolean> {
    return (await new Contract(proxy, PROXY_ABI, provider).getFunction(
        'hasRole'
    )(role, account)) as boolean
}

export async function isPaused(
    provider: Provider,
    proxy: string
): Promise<boolean> {
    return (await new Contract(proxy, PROXY_ABI, provider).getFunction(
        'paused'
    )()) as boolean
}

/** Throws InvalidConfiguration (decoded by the caller) if the version is not registered. */
export async function checkConfiguration(
    provider: Provider,
    configurationManagement: string,
    configurationId: string,
    version: bigint
): Promise<void> {
    await new Contract(
        configurationManagement,
        CONFIGURATION_MANAGEMENT_ABI,
        provider
    ).getFunction('checkConfiguration')(configurationId, version)
}

/** Pure: what changes between two routings and their interface support. */
export function diffRouting(
    current: Routing,
    target: Routing,
    currentInterfaces: Record<string, boolean>,
    targetInterfaces: Record<string, boolean>
): UpgradeDiff {
    const businessOf = (routing: Routing, facet: string) =>
        routing.facets.find((f) => f.address === facet)?.businessId
    const diff: UpgradeDiff = {
        changed: [],
        added: [],
        removed: [],
        interfaces: [],
    }
    const selectors = [
        ...new Set([
            ...Object.keys(current.selectors),
            ...Object.keys(target.selectors),
        ]),
    ].sort()
    for (const selector of selectors) {
        const from = current.selectors[selector]
        const to = target.selectors[selector]
        const change: RouteChange = {
            selector,
            ...(from && { from, fromBusinessId: businessOf(current, from) }),
            ...(to && { to, toBusinessId: businessOf(target, to) }),
        }
        if (!from) diff.added.push(change)
        else if (!to) diff.removed.push(change)
        else if (from !== to) diff.changed.push(change)
    }
    const interfaceIds = [
        ...new Set([
            ...Object.keys(currentInterfaces),
            ...Object.keys(targetInterfaces),
        ]),
    ].sort()
    for (const interfaceId of interfaceIds) {
        const from = currentInterfaces[interfaceId] ?? false
        const to = targetInterfaces[interfaceId] ?? false
        if (from !== to) diff.interfaces.push({ interfaceId, from, to })
    }
    return diff
}

/** Pure: every way the diff breaks the policy; empty when the switch may go ahead. */
export function checkUpgradePolicy(
    target: Routing,
    diff: UpgradeDiff,
    policy: UpgradePolicy
): string[] {
    const allowed = new Set(policy.allowedBusinessIds.map(lower))
    const violations: string[] = []
    for (const c of diff.added)
        violations.push(
            `selector ${c.selector} added (facet ${c.to}, business id ${c.toBusinessId})`
        )
    for (const c of diff.removed)
        violations.push(
            `selector ${c.selector} removed (was facet ${c.from}, business id ${c.fromBusinessId})`
        )
    for (const c of diff.changed) {
        if (c.fromBusinessId !== c.toBusinessId)
            violations.push(
                `selector ${c.selector} moves to another business id (${c.fromBusinessId} → ${c.toBusinessId})`
            )
        else if (!allowed.has(c.fromBusinessId!))
            violations.push(
                `selector ${c.selector} of business id ${c.fromBusinessId}, not allowed to change, moves ${c.from} → ${c.to}`
            )
    }
    for (const i of diff.interfaces)
        violations.push(
            `interface ${i.interfaceId} ${i.to ? 'becomes supported' : 'is no longer supported'}`
        )
    if (policy.expectedFacet) {
        const expected = getAddress(policy.expectedFacet)
        const facet = target.facets.find((f) => f.address === expected)
        if (!facet)
            violations.push(
                `expected facet ${expected} is not in the target configuration`
            )
        else if (!allowed.has(facet.businessId))
            violations.push(
                `expected facet ${expected} has business id ${facet.businessId}, which is not allowed to change`
            )
        else
            for (const other of target.facets)
                if (
                    other.businessId === facet.businessId &&
                    other.address !== expected
                )
                    violations.push(
                        `business id ${facet.businessId} is served by ${other.address} as well as the expected facet ${expected}`
                    )
    }
    return violations
}

/** Pure: differences between two role snapshots, for the roles of the baseline. */
export function diffRoles(
    baseline: Record<string, string[]>,
    actual: Record<string, string[]>
): string[] {
    const out: string[] = []
    for (const [role, before] of Object.entries(baseline)) {
        const after = actual[lower(role)] ?? actual[role] ?? []
        const gained = after.filter((m) => !before.includes(m))
        const lost = before.filter((m) => !after.includes(m))
        if (gained.length) out.push(`role ${role}: added ${gained.join(', ')}`)
        if (lost.length) out.push(`role ${role}: removed ${lost.join(', ')}`)
    }
    return out
}

/** Pure: selectors whose facet differs between what was expected and what is routed. */
export function diffSelectorMaps(
    expected: Record<string, string>,
    actual: Record<string, string>
): string[] {
    const selectors = [
        ...new Set([...Object.keys(expected), ...Object.keys(actual)]),
    ].sort()
    return selectors
        .filter((s) => expected[s] !== actual[s])
        .map(
            (s) =>
                `selector ${s}: expected ${expected[s] ?? 'none'}, routed to ${actual[s] ?? 'none'}`
        )
}

export function sameAddress(a: string, b: string): boolean {
    return getAddress(a) === getAddress(b)
}
