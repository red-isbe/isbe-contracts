# Proof upgrade procedure (EvidenceRegistryFacet → ProofFacet)

Upgrades a deployed evidence registry proxy to `ProofFacet` **in place**: the proxy keeps its
address, records, roles and event history; no use case proxy is redeployed and the governance
diamond's own facets are not cut. Why the identifiers stay the same is explained in
[ADR_014](../adrs/ADR_014-Proof-Rename.md).

> Status: prepared in ISBEMAIN-282 and rehearsed on the Hardhat network only
> (`test/ProofUpgrade.spec.ts`). It has **not** been run on DEV, PRE or PRO.

## Contents

1. [How the upgrade works](#1-how-the-upgrade-works)
2. [Prerequisites](#2-prerequisites)
3. [Pre-flight (read only)](#3-pre-flight-read-only)
4. [Procedure](#4-procedure)
5. [Verification](#5-verification)
6. [Rollback](#6-rollback)
7. [Known inconsistencies](#7-known-inconsistencies)
8. [Consumer compatibility](#8-consumer-compatibility)

---

## 1. How the upgrade works

A use case proxy stores a configuration id and a configuration version. On every call it asks
the governance diamond (`0x…15BE`) which facet serves the selector in that configuration
version. A configuration version is immutable and lists (business id, business logic version)
pairs.

The upgrade therefore has three parts:

1. Deploy `ProofFacet` as a **new version of the existing business logic** (same business id).
2. Register a **new version of the existing configuration** that points to it.
3. Switch each proxy to that configuration version with
   `IsbeCutFacet.setIsbeProxyConfiguration`.

Steps 1 and 2 touch only the governance registries (`BusinessLogicFactory`,
`ConfigurationManagement`), not the diamond's facets. Step 3 writes two slots in the proxy's own
storage. Records stay where they are, at the storage position kept by ADR_014.

---

## 2. Prerequisites

| Who                         | Needs                                                                                                                     | Where              |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| Deployer (steps 1–2)        | `BUSINESS_LOGIC_DEPLOYER_ROLE` (`0xdc99c621…1418069`) and `GOVERNANCE_CONFIGURATION_MANAGER_ROLE` (`0xc4fca0e2…99e5e7fb`) | Governance diamond |
| Proxy admin (steps 3 and 5) | `DEFAULT_ADMIN_ROLE` (`0x00…00`) — the account that deployed the proxy, unless it was changed                             | Each proxy         |
| Operator (step 4)           | `CONFIGURATION_MANAGER_ROLE` (`0xdc4b85a1…2cf26b1e0b`), lent by the proxy admin for the switch                            | Each proxy         |

- Build from the commit that is released: `npx hardhat compile`. The artifact used is
  `artifacts/contracts/proof/ProofFacet.sol/ProofFacet.json`.
- The proxy must not be paused (locally or by `pauseIsbe`): while paused, `grantRole`,
  `revokeRole` and `setIsbeProxyConfiguration` all revert with `IsPaused`.
- Order: DEV, then PRE, then PRO, with the consumer checks of section 5 between environments.

Shell variables used below (`NET` is the Hardhat network whose RPC points to the target
environment):

```bash
export NET=<network>
export GOV=0x00000000000000000000000000000000000015BE
export PROXY=<proof proxy address>
export BUSINESS_ID=0xb84a16ff9aa61d5a1a2bad20063e6d47a6aee28c520725df3ab67aeae341896e
export CONFIG_ID=0xcee7d53a561de6a5a6ff563b9b446fbd1d645a36626446642f77ce9c754656d4
export CM_ROLE=0xdc4b85a1ab8a3dbc4b47e1626cb620f2a5a5e4753d049a2d71f76e2cf26b1e0b
export ADMIN_ROLE=0x0000000000000000000000000000000000000000000000000000000000000000
export HASH_TIMESTAMP_ROLE=0x3bb8341caefb6dc4800c130d6d6d2789f8c4e534bc168ff9a7eda2e2831a721f
export OPERATOR=<account that runs step 4>
```

The proxies the consumers use today, as hardcoded in `isbe-proof` (confirm them in the
pre-flight):

| Environment | Proxy                                        |
| ----------- | -------------------------------------------- |
| DEV         | to be confirmed                              |
| PRE         | `0xD44c2BcE325c2165b675E2969c8a1046444b63E4` |
| PRO         | `0xCf6eb311780F49BcD8A49c9d9AF17A1f79d9842B` |

---

## 3. Pre-flight (read only)

Record every answer: it is the baseline for section 5 and for rollback.

1. **What the proxy runs on.** The proxy's own storage is the source of truth; the
   `ProxyFactory` index is only written at deployment.

    ```bash
    npx hardhat getIsbeProxyConfiguration --network $NET --proxy $PROXY
    ```

    Expect `$CONFIG_ID`, configuration management `$GOV` and a **pinned** version, usually 1:
    `export PREV=<version>`. If the version is 0, see [7.2](#72-proxies-on-version-0-follow-every-new-version).

2. **What that configuration contains.**

    ```bash
    npx hardhat getConfig --network $NET --factory $GOV --config-id $CONFIG_ID --config-version $PREV
    npx hardhat getBusinessLogicVersions --network $NET --factory $GOV --business-id $BUSINESS_ID
    ```

    Expect `$BUSINESS_ID` plus the five built-in proxy facets that `setConfiguration` adds by
    itself (pause, access control, access control DID, cut, loupe). If the Proof version is 0,
    see [7.3](#73-business-version-0-is-resolved-at-registration). Note the number of business
    logic versions (`N`): `ProofFacet` will be `N+1`.

3. **Whether the built-in facets have moved on.** Step 2 registers them at their **latest**
   business versions, so if any of them has a newer version than the one in `PREV`, the switch
   upgrades it as well (see [7.4](#74-setconfiguration-adds-the-built-in-facets-at-their-latest-version)).
   Compare the addresses in `PREV` with the latest of each:

    ```bash
    npx hardhat facetAddresses --network $NET --factory $GOV --config-id $CONFIG_ID --config-version $PREV
    npx hardhat getBusinessLogicVersions --network $NET --factory $GOV --business-id <built-in business id>
    ```

    The built-in business ids are in `BASE_RESOLVER_KEYS` (`tasks/deployment/constants/resolverKeys.ts`).
    If one differs, stop: upgrading it is a separate decision from this rename.

4. **The latest configuration version** (`LATEST`). There is no getter: the highest version for
   which this succeeds.

    ```bash
    npx hardhat checkConfiguration --network $NET --diamond $GOV --config-id $CONFIG_ID --config-version <n>
    ```

5. **Every proxy on this configuration**, for each version from 0 to `LATEST`. Each one is
   upgraded separately; those on version 0 switch at step 2.

    ```bash
    npx hardhat getDeployedProxiesByConfiguration --network $NET --diamond $GOV --config-id $CONFIG_ID --config-version <n>
    ```

6. **Facets, roles and pause state of each proxy.**

    ```bash
    npx hardhat getFacetAddresses --network $NET --diamond $PROXY
    npx hardhat getRoleMembers --network $NET --diamond $PROXY --role $ADMIN_ROLE
    npx hardhat getRoleMembers --network $NET --diamond $PROXY --role $CM_ROLE
    npx hardhat getRoleMembers --network $NET --diamond $PROXY --role $HASH_TIMESTAMP_ROLE
    npx hardhat isPaused --network $NET --diamond $PROXY
    ```

    The proxy admin must be in `DEFAULT_ADMIN_ROLE`; `CONFIGURATION_MANAGER_ROLE` should hold
    only `$GOV`; `isPaused` must be false.

7. **A sample of records to compare afterwards**: a few known hashes with
   `getEvidenceRecord(hash, did)` / `getEvidenceRecordByAccount(hash, account)`, and
   `getEvidenceRecordsCount(hash)` / `getAccountEvidenceRecordsCount(hash)` (through
   `npx hardhat console --network $NET`, or from the verifier).

Stop if anything differs from what is expected above.

---

## 4. Procedure

### Step 1 — Deploy `ProofFacet` as business logic version N+1

```bash
npx hardhat deployBusinessLogic --network $NET --factory $GOV --business-id $BUSINESS_ID \
  --bytecode-path ./artifacts/contracts/proof/ProofFacet.sol/ProofFacet.json
```

`BusinessLogicFactory` rejects the bytecode if its `businessIdIntrospection()` is not
`$BUSINESS_ID`. Take the version and address from the `Deployed` event:
`export PROOF_VERSION=<N+1>` and note the address (`PROOF_FACET`).
No proxy changes.

### Step 2 — Register configuration version `NEXT`

Pass the Proof entry with version `N+1`; `setConfiguration` adds the built-in facets itself.
If configuration `PREV` had other use-case entries (it has none today), repeat them with their
versions.

```bash
npx hardhat setConfig --network $NET --factory $GOV --config-id $CONFIG_ID \
  --business-ids "[\"$BUSINESS_ID\"]" --versions "[$PROOF_VERSION]"
```

- Use the **explicit** version `N+1`, never 0 (see [7.3](#73-business-version-0-is-resolved-at-registration)).
- Take the new configuration version from the `ConfigurationSet` event: `export NEXT=<version>`.
- Pinned proxies do not change. **Proxies on version 0 switch to `ProofFacet` now.**
- Before switching any proxy, check that `NEXT` differs from `PREV` only in the Proof facet:

    ```bash
    npx hardhat facetAddresses --network $NET --factory $GOV --config-id $CONFIG_ID --config-version $NEXT
    ```

    Every address must match `PREV` except the old facet, replaced by `PROOF_FACET`.

### Step 3 — Lend `CONFIGURATION_MANAGER_ROLE` to the operator

Run as the proxy admin:

```bash
npx hardhat grantRole --network $NET --diamond $PROXY --role $CM_ROLE --account $OPERATOR
```

### Step 4 — Switch the proxy

Run as the operator:

```bash
npx hardhat setIsbeProxyConfiguration --network $NET --proxy $PROXY --factory $GOV \
  --config-id $CONFIG_ID --config-version $NEXT
```

The task simulates the call first (missing role, pause or unknown configuration fail before
sending), then checks the `IsbeProxyConfigurationSet` event and reads the proxy's storage back.
It costs about 61k gas.

### Step 5 — Take the role back

Run as the proxy admin:

```bash
npx hardhat revokeRole --network $NET --diamond $PROXY --role $CM_ROLE --account $OPERATOR
```

Repeat steps 3–5 for every proxy found in step 3.5. Steps 1 and 2 run once per environment.

---

## 5. Verification

1. `getIsbeProxyConfiguration --proxy $PROXY` reports version `NEXT`. The `ProxyFactory index`
   line still says `PREV` and is flagged as different: that is expected (see
   [7.1](#71-the-proxyfactory-index-does-not-follow-setisbeproxyconfiguration)).
2. `getFacetAddresses --diamond $PROXY` lists `PROOF_FACET` where the old facet was, and the
   same built-in facets as before.
3. `getRoleMembers` returns the same members as in the pre-flight for the three roles;
   `CONFIGURATION_MANAGER_ROLE` holds only `$GOV` again.
4. The sampled records read exactly as before, and `supportsInterface(0xd46be940)` is true.
5. Consumers: `isbe-proof`'s setup wizard check passes against the proxy and a new evidence
   registers; the verifier verifies one historical and one new evidence.
6. `getFacetAddresses --diamond $GOV` (or `showDiamondFacets`) is unchanged.

---

## 6. Rollback

Switch the proxy back to `PREV` with steps 3–5 and `--config-version $PREV`. Configuration
versions are immutable, so `PREV` still points to the original facet; nothing is redeployed.
Records written by `ProofFacet` stay readable, because both facets use the same storage layout
(`test/ProofUpgrade.spec.ts`, "rollback").

Proxies on version 0 cannot be rolled back this way: they follow the latest configuration. To
move them back, register yet another configuration version pointing to the original business
logic version, or pin them with `setIsbeProxyConfiguration --config-version $PREV`.

---

## 7. Known inconsistencies

Found while preparing this procedure (ISBEMAIN-282). None of them blocks the upgrade, and none
is changed by it. Each is covered by a test in `test/ProofUpgrade.spec.ts`.

### 7.1 The ProxyFactory index does not follow setIsbeProxyConfiguration

`ProxyFactory` writes `configurationToProxyAddress`, `proxyAddressToConfigurationId` and
`proxyAddressToVersion` once, in `deployUseCase`. After the switch, `getConfigurationByProxy`
still returns (`$CONFIG_ID`, `PREV`) and `getDeployedProxiesByConfiguration(…, NEXT)` does not
list the proxy. Anything that reads these to find "the proxies on version X" is wrong after an
upgrade; read the proxy's storage instead (`getIsbeProxyConfiguration`).

### 7.2 Proxies on version 0 follow every new version

A proxy deployed with configuration version 0 resolves the latest version on every call, so it
moves to `ProofFacet` as soon as step 2 is mined, without any proxy-level action. Any
`setConfig` on `$CONFIG_ID` changes such proxies at once.

### 7.3 Business version 0 is resolved at registration

In `setConfiguration`, a business version 0 is resolved to the latest business logic version
**when the configuration is registered**: the facets are snapshotted then. `getConfiguration`
still reports 0, and `_getFacetAddress` (used for init calls) resolves the current latest. So
the configuration reads as "latest" while its proxies keep the facet that was latest at
registration. The deployers (`deployAllClean`, `deployProofForEntity`) register configurations
with business version 0.

### 7.4 setConfiguration adds the built-in facets at their latest version

Every configuration version gets the pause, access control, access control DID, cut and loupe
facets added by `setConfiguration`, each resolved to its **latest** business logic version at
registration (and reported with version 0 by `getConfiguration`, as in 7.3). The caller cannot
choose their versions. So a new configuration version made only to change one use-case facet
also picks up any newer built-in facet, and switching a proxy to it upgrades those too. The
pre-flight (step 3.3) and the check after step 2 catch it; if it happens, the rename and the
built-in upgrade cannot be separated without first deploying the older built-in versions again
as new versions.

### 7.5 Deployers pin proxies to configuration version 1

`CleanUseCaseDeployer` and `UseCaseDeployer` deploy proxies with configuration version 1
regardless of the version `setupConfiguration` returned. If the configuration already had a
version, a new deployment runs version 1 instead of the one just registered.

### 7.6 No governance path for setIsbeProxyConfiguration

`deployUseCase` gives `CONFIGURATION_MANAGER_ROLE` only to the factory (the governance
diamond), and `DEFAULT_ADMIN_ROLE` to the factory and the deploying account. The governance
diamond calls proxies only to pause and unpause them (`pauseIsbe`, `unpauseIsbe`); nothing in it
forwards `grantRole` or `setIsbeProxyConfiguration`, so it cannot use either role for an
upgrade. Upgrading a pinned proxy therefore needs the deploying account (or another
`DEFAULT_ADMIN_ROLE` member) to lend the role (steps 3 and 5). If that key is lost, the proxy
can only be upgraded if it is on version 0.

### 7.7 Pause blocks role changes

While a proxy is paused, `grantRole` and `revokeRole` revert with `IsPaused`. Pausing a proxy
between steps 3 and 5 leaves the operator holding `CONFIGURATION_MANAGER_ROLE` until it is
unpaused.

### 7.8 The configuration management address is a parameter

`setIsbeProxyConfiguration` takes the configuration management contract as an argument and
stores it, after checking that the configuration exists there. A holder of
`CONFIGURATION_MANAGER_ROLE` can point the proxy at any contract that implements the interface.
This is why the role is lent for one call and taken back.

### 7.9 No getter for the proxy's own configuration

`IsbeLoupeFacet` exposes facets but not the proxy's (configuration id, version).
`getIsbeProxyConfiguration` reads the two storage slots
(`keccak256('isbe.contracts.isbe.proxy.storage')` and the next one) directly.

---

## 8. Consumer compatibility

Reviewed against `red-isbe/isbe-proof` (main, "ISBE Proof 0.1.0") and
`red-isbe/isbe-evidence-verifier` (main). Neither is modified by ISBEMAIN-282.

| What the consumer uses                                                                          | After the upgrade                          |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Human-readable ABI of the ten functions                                                         | Same selectors and return types            |
| `EvidenceRegistered`, `EvidenceRegisteredByAccount` and their topics, including historical logs | Same topics; old and new logs decode alike |
| Custom errors                                                                                   | Same selectors                             |
| `HASH_TIMESTAMP_ROLE`                                                                           | Same value; members kept                   |
| Fixed proxy addresses (PRE, PRO)                                                                | Same addresses                             |
| `EVIDENCE_CONTRACT_ADDRESS` environment variable                                                | Unchanged (consumer naming)                |
| DID service type `ISBEEvidenceRegistry`                                                         | Unchanged (published in DID documents)     |
| User-facing strings that say "EvidenceRegistry"                                                 | Cosmetic; for the consumers to rename      |
| `@red-isbe/isbe-contracts` package                                                              | Not used by either                         |
