# Domains Registry

The registry records which decentralized identifiers (DIDs) control each domain and when each association was active. An operator opens or closes an association through the use-case proxy. Anyone can query current or historical membership, including while the proxy is paused. Domain IDs are case-sensitive strings. Controller DIDs are bytes32 identifiers supplied as 0x followed by 64 hexadecimal digits.

## Quick start

Run these commands from the repository root with Node.js 20 or later. The tests create their own local governance deployment.

```bash
npm ci
npx hardhat compile
npx hardhat test test/DomainsRegistry.spec.ts
```

For deployment, select a configured network with an existing ISBE factory diamond and a signer authorized to deploy through it. The example uses the K1 genesis validation network. Configure its RPC settings and signer in the environment or local `.env` first. Both genesis validation networks require `ACCOUNTS`, including for preview. See the [repository setup guide](../../../README.md).

```bash
NETWORK=genesis_validation_network_k1
DIAMOND=0x00000000000000000000000000000000000015BE
npx hardhat domainregistry:deploy --network "$NETWORK" --diamond "$DIAMOND" --dry-run
npx hardhat domainregistry:deploy --network "$NETWORK" --diamond "$DIAMOND"
```

Use the **Use-case address (proxy)** printed by deployment for every command below. By default the deployment signer is the initial registry operator. This Bash example opens an association, reads it, then closes it. Choose a domain and DID whose association is currently inactive.

```bash
read -rp 'Use-case address (proxy): ' PROXY
DOMAIN='Example.org'
DID=$(node -e "console.log(require('ethers').id('did:example:Alice'))")
registry() { npx hardhat "domainregistry:$1" --network "$NETWORK" --contract-address "$PROXY" "${@:2}"; }

registry addController --domain-id "$DOMAIN" --did "$DID"
registry getDomains --page 1 --page-size 20
registry getControllers --domain-id "$DOMAIN" --page 1 --page-size 20
registry isController --domain-id "$DOMAIN" --did "$DID"

# Use the Unix timestamp printed by addController, in seconds.
read -rp 'ControllerAdded timestamp: ' AT
registry getControllersAt --domain-id "$DOMAIN" --timestamp "$AT"
registry isControllerAt --domain-id "$DOMAIN" --did "$DID" --timestamp "$AT"
registry removeController --domain-id "$DOMAIN" --did "$DID"
```

## Public registry functions

Both writes are nonpayable transactions with no Solidity return value. In order, their modifiers require an unpaused proxy (`whenNotPaused`, error `IsPaused`), a caller with `_DOMAINS_REGISTRY_ROLE` (`onlyRole`, error `AccountHasNoRole`), and a nonempty domain (`emptyString`, error `EmptyString`) and a nonzero DID (`bytes32IsNotZero`, error `EmptyBytes32`). The role applies across domains. The writes perform a constant number of registry operations as the history grows. Hashing, storing and emitting strings still depends on their byte length.

### addController(string domainId, bytes32 did) — transaction

Opens an association between the named domain and controller DID at the current block timestamp. The first addition registers the domain automatically. A returning DID keeps its original position and gains a new period. An already active pair reverts with `ControllerAlreadyActive(domainId, did)`. Emits `ControllerAdded(domainId, did, timestamp, actor)`, where the indexed actor is the caller.

### removeController(string domainId, bytes32 did) — transaction

Closes the specified pair's open period at the current block timestamp. An unknown or inactive pair reverts with `ControllerNotActive(domainId, did)`. Emits `ControllerRemoved(domainId, did, timestamp, actor)`. The domain, DID and closed periods remain available for historical queries.

### getDomains(uint256 page, uint256 pageSize) — view

Returns `(items, total, howMany, prev, next)`. The items are domain IDs in registration order, including domains with no active controller. Pages start at one. A size outside 1–100 reverts with `InvalidPageSize(pageSize)`. A page beyond the last returns an empty items array.

### getControllers(string domainId, uint256 page, uint256 pageSize) — view

Returns `(items, total, howMany, prev, next)` for the active DIDs of the supplied domain, in first-association order. Pages start at one with a size from 1 to 100. An unknown domain or one with no active controllers has a total of zero.

### getControllersAt(string domainId, uint256 timestamp) — view

Returns a `bytes32[]` in first-association order for the specified domain at the supplied Unix second. An empty result means no controller matched. A timestamp later than the current block reverts with `FutureTimestamp(timestamp)`, including for an unknown domain.

### isController(string domainId, bytes32 did) — view

Returns a `bool` indicating whether the specified pair currently has an open period. An unknown or inactive pair returns `false`. No input modifier or role is required.

### isControllerAt(string domainId, bytes32 did, uint256 timestamp) — view

Returns a `bool` indicating whether the pair was active at the supplied Unix second. An unknown pair returns `false` for a valid timestamp. A future timestamp reverts with `FutureTimestamp(timestamp)`.

All five views are public and remain available while paused. Periods include their start and exclude their end. If several changes share a timestamp, historical queries return the final state at that timestamp. The interface advises against using the two historical queries inside transactions.

## Contracts and implementation functions

- [IDomainsRegistry.sol](../../../contracts/identity/domainsregistry/IDomainsRegistry.sol) defines the seven public operations above, the two events and the four registry-specific errors. The shared access, pause and empty-string errors come from inherited functionality.
- [DomainsRegistry.sol](../../../contracts/identity/domainsregistry/DomainsRegistry.sol) implements the public interface, enforces the write restrictions and rejects future historical queries. Its internal pure `_implementedInterfaces()` takes no arguments and returns a one-element `bytes4[]` containing the registry interface ID.
- [DomainsRegistryInternal.sol](../../../contracts/identity/domainsregistry/DomainsRegistryInternal.sol) stores domains and controllers under hashed domain IDs and the supplied controller keys. Separate key arrays preserve registration order. Each controller has an ordered array of periods, with zero marking an open end.
- [DomainsRegistryFacet.sol](../../../contracts/identity/domainsregistry/DomainsRegistryFacet.sol) is the deployable implementation. Its three external pure metadata functions take no arguments and have no access or pause modifiers. `interfacesIntrospection()` returns the supported interface IDs as `bytes4[]`. `businessIdIntrospection()` returns the registry resolver key as `bytes32`. `selectorsIntrospection()` returns the seven public registry selectors as `bytes4[]` for proxy routing.

The internal storage functions have no external selectors or access modifiers. The public entry points apply caller and input checks.

- `_addController(domainId, did)` and `_removeController(domainId, did)` write storage, return nothing and emit the corresponding event. They enforce the active/inactive preconditions described above.
- `_getDomains(page, pageSize)` is a view returning the domain IDs and pagination metadata. It checks the page size before calculating the offset.
- `_controllers(domainId, timestamp, historical)` is a view returning matching bytes32 DIDs. It scans the domain's controller keys, checking current membership when the flag is false or membership at the supplied time when true.
- `_active(controller)` is a view returning whether the controller storage record has an open final period. `_activeAt(controller, timestamp)` is a view returning historical membership by binary search over period start times. Both handle an empty history.
- `_domain(domainId)` is a view returning the domain storage reference for the hashed ID. `_registryStorage()` is a private pure function returning a storage reference rooted at the registry's dedicated slot. Neither requires that a domain already exist.

## Tests

The [Mocha and Chai suite](../../../test/DomainsRegistry.spec.ts) uses Hardhat, ethers and a snapshot fixture. The fixture deploys governance, registers the facet bytecode with the factory, publishes a test configuration and deploys an unpaused use-case proxy. It obtains the proxy address from the deployment event and grants the registry role to an operator. Tests exercise the proxy with distinct admin, operator and reader accounts. Each case starts from the same fixture state.

The fixture inputs use bytes32 DIDs, and both writes are checked for rejection of the zero DID. The seven cases cover initial state and future timestamps, role enforcement and revocation, pause and resume, invalid writes, pagination including inactive domains, independent histories and reactivation, and multiple changes at one timestamp. Assertions check return values, custom errors and events. The last case controls mining so several transactions execute in one block and checks the resulting historical membership. Run the focused command in Quick start after changing the contracts.

## Deployment and reuse

The [deployment task](../../../tasks/domainsregistry/deployDomainsRegistry.ts) selects the network signature provider and calls the [deployment script](../../../scripts/domainsregistry/deployDomainsRegistry.ts). The dry run resolves the account and prints the plan. A live run requires compiled artifacts and access to the factory.

1. `prepareRegistryPlan` validates addresses, determines the resolver key and configuration ID, and assigns the registry role to the operator. Supply `--operator ADDRESS` to choose a different operator. Optional `--rbac-roles` and `--rbac-members` accept equally sized JSON arrays of role IDs and corresponding nonempty member lists. Duplicate and reserved roles are rejected.
2. `deployDomainsRegistry` checks account nonces and balance and inspects existing configuration and business versions. It compares an existing implementation's runtime bytecode with the compiled facet or deploys a missing implementation through the factory.
3. It publishes the configuration if needed and deploys an initially active use-case proxy via the factory, or reuses the existing proxy for that configuration. Ambiguous proxy or configuration versions require inspection. A rerun verifies requested grants on a reused proxy.
4. It verifies the proxy configuration and requested roles and calls `getDomains(1, 1)` through the proxy. The task prints the proxy and implementation addresses, versions, signer and operator. Use the proxy for registry operations.

## Management tasks and receipts

The [task definitions](../../../tasks/domainsregistry/domainRegistryTools.ts) expose the seven commands in Quick start. Each accepts the selected network and `--contract-address`. The two write tasks also require the network signer to hold the registry role. Their [operation scripts](../../../scripts/domainsregistry) validate the address and inputs, check deployed code, simulate the call, submit the signed transaction and verify the corresponding event in the receipt. Their result includes the proxy, domain, DID, actor, timestamp, transaction hash and block number. If confirmation is uncertain, inspect the receipt for the printed hash before retrying.

The five read tasks use the RPC provider without a signer. The list tasks print identifiers and the membership tasks print a boolean. Supply page numbers, page sizes and timestamps as unsigned decimal strings. For the underlying CLI options of any task, run for example `npx hardhat help domainregistry:getControllersAt`.
