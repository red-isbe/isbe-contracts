# Proof upgrade procedure (EvidenceRegistryFacet → ProofFacet)

Upgrades a deployed evidence registry proxy to `ProofFacet` **in place**: the proxy keeps its
address, records, roles and event history. No use case proxy is redeployed and the governance
diamond's own facets are not cut. Why the identifiers stay the same is explained in
[ADR_014](../adrs/ADR_014-Proof-Rename.md). The procedure is rehearsed on the Hardhat network in
`test/ProofUpgrade.spec.ts`.

## Contents

1. [How the upgrade works](#1-how-the-upgrade-works)
2. [Prerequisites](#2-prerequisites)
3. [Pre-flight (read only)](#3-pre-flight-read-only)
4. [Procedure](#4-procedure)
5. [Temporary CONFIGURATION_MANAGER_ROLE](#5-temporary-configuration_manager_role)
6. [Verification](#6-verification)
7. [Rollback](#7-rollback)
8. [Blockscout verification](#8-blockscout-verification)

---

## 1. How the upgrade works

A use case proxy stores a configuration management address, a configuration id and a
configuration version, and asks the governance diamond (`0x…15BE`) which facet serves each
selector in that configuration version. The upgrade:

1. deploys `ProofFacet` as a **new version of the existing business logic** (same business id);
2. registers a **new version of the existing configuration**;
3. switches each proxy to it with `IsbeCutFacet.setIsbeProxyConfiguration`.

Steps 1 and 2 touch only the governance registries; step 3 writes the proxy's own
configuration slots. Records stay at the storage position kept by ADR_014.

**A configuration routes the latest business logic.** `setConfiguration` stores the business
versions it is given, but snapshots the facets of the **latest** business logic of each id at
registration (`_addGovernanceFacetsAndBuildAddressList`), and adds the built-in facets (pause,
access control, access control DID, cut, loupe) at their latest versions too. So
`getConfiguration` says which version was asked for, while `facets` / `facetAddress` say what
is routed. Every check below compares what is routed. Consequences:

- Nothing may deploy another version of the Proof business id or of a built-in facet between
  steps 1 and 2. `setIsbeProxyConfiguration --expected-facet` refuses the switch if it happened.
- Proxies deployed on configuration version 0 follow the latest configuration version and move
  to `ProofFacet` as soon as step 2 is mined; their rollback is described in
  [7.2](#72-proxies-on-configuration-version-0).

---

## 2. Prerequisites

| Who                   | Needs                                                                            | Where              |
| --------------------- | -------------------------------------------------------------------------------- | ------------------ |
| Deployer (steps 1, 3) | `BUSINESS_LOGIC_DEPLOYER_ROLE` and `GOVERNANCE_CONFIGURATION_MANAGER_ROLE`       | Governance diamond |
| Proxy admin           | `DEFAULT_ADMIN_ROLE` on the proxy (the account that deployed it, unless changed) | Each proxy         |
| Operator (step 4)     | `CONFIGURATION_MANAGER_ROLE`, lent by the proxy admin for one switch (section 5) | Each proxy         |

Use the proxy admin as the operator whenever possible. The proxy must not be paused: while
paused, `grantRole`, `revokeRole`, `renounceRole` and `setIsbeProxyConfiguration` revert.

```bash
export NET=<hardhat network of the environment>
export CHAIN_ID=<chain id>
export GENESIS=<hash of block 0>     # several networks can share a chain id
export GOV=0x00000000000000000000000000000000000015BE
export PROXY=<proof proxy address>
export BUSINESS_ID=0xb84a16ff9aa61d5a1a2bad20063e6d47a6aee28c520725df3ab67aeae341896e
export CONFIG_ID=0xcee7d53a561de6a5a6ff563b9b446fbd1d645a36626446642f77ce9c754656d4
export CM_ROLE=0xdc4b85a1ab8a3dbc4b47e1626cb620f2a5a5e4753d049a2d71f76e2cf26b1e0b
export HASH_TIMESTAMP_ROLE=0x3bb8341caefb6dc4800c130d6d6d2789f8c4e534bc168ff9a7eda2e2831a721f
export OPERATOR=<account that runs the switch>

# setIsbeProxyConfiguration with the arguments every switch shares (bash and zsh)
switch() {
  npx hardhat setIsbeProxyConfiguration --network $NET --factory $GOV --config-id $CONFIG_ID \
    --expected-chain-id $CHAIN_ID --expected-genesis-hash $GENESIS \
    --allowed-business-ids "[\"$BUSINESS_ID\"]" --watch-roles "[\"$HASH_TIMESTAMP_ROLE\"]" "$@"
}
```

`setIsbeProxyConfiguration` never grants or revokes roles. Before sending, it checks the
network (chain id and genesis hash), the proxy's current configuration management address,
configuration id and version, that the target version is registered, the pause state, who
holds `CONFIGURATION_MANAGER_ROLE`, and the full selector-to-facet and ERC-165 difference
between what the proxy runs and the target; it then simulates the call. After sending, it
checks the event, the proxy's storage, the facet of every selector, every interface and the
watched role members. `--dry-run` runs every check and the simulation without sending.

---

## 3. Pre-flight (read only)

Nothing here sends a transaction. Stop at the first unexpected answer.

1. **Current configuration** of the proxy, from its own storage:
   `npx hardhat getIsbeProxyConfiguration --network $NET --proxy $PROXY`. It must use `$GOV`
   and `$CONFIG_ID` on an explicit version: `export PREV=<version>`. Version 0 means the proxy
   follows the latest configuration: see 7.2 before going on.
2. **Facets** of `PREV`: `npx hardhat facets --network $NET --factory $GOV --config-id $CONFIG_ID --config-version $PREV`.
   Note the Proof facet: `export ORIGINAL_FACET=<address>`. Each built-in facet must be the
   latest version of its business id (`getBusinessLogicVersions`), otherwise step 3 would
   upgrade it too and the switch is refused.
3. **Roles and pause**: `getRoleMembers --role $CM_ROLE --diamond $PROXY` must list `$GOV` only;
   note the members of `DEFAULT_ADMIN_ROLE` and `HASH_TIMESTAMP_ROLE`; `isPaused` is false.
4. **Proxies on version 0**: `getDeployedProxiesByConfiguration --config-id $CONFIG_ID --config-version 0`,
   each confirmed with `getIsbeProxyConfiguration` (the index is written at deployment only).
   Pin each one to `PREV` in step 2, or accept that its rollback is 7.2(b).
5. **Dry run**: `switch --dry-run --simulate-from $GOV --proxy $PROXY --config-version $((PREV + 1)) --expected-current-version $PREV`
   must fail only with `… v<PREV+1> is not registered`.
6. **A sample of records** (`getEvidenceRecord`, `getEvidenceRecordByAccount`, and the counts)
   to compare after the switch.

---

## 4. Procedure

### Step 0 — Freeze the artifact

Compile the released commit once and keep `ProofFacet.json`, `ProofFacet.dbg.json` and its
build-info (`artifacts/build-info/<id>.json`) outside the working tree, with their SHA-256.
Every environment is deployed and verified from these files, never from a new compilation:

```bash
export ARTIFACT=<frozen ProofFacet.json>
export BUILD_INFO=<frozen build-info json>
```

### Step 1 — Deploy `ProofFacet` as business logic version N+1

```bash
npx hardhat deployBusinessLogic --network $NET --factory $GOV --business-id $BUSINESS_ID \
  --bytecode-path $ARTIFACT
```

From the `Deployed` event: `export PROOF_FACET=<address>`; its version must be `N+1`. Compare
the runtime code at `$PROOF_FACET` with the artifact's `deployedBytecode`. The facet is created
with `CREATE2` from `$GOV` (salt from business id and version), so the same bytecode at the same
version gets the same address on every network.

### Step 2 — Pin proxies on version 0 (only if pre-flight step 4 decided so)

Section 5 for each such proxy with
`TARGET=(--proxy <proxy> --config-version $PREV --expected-current-version 0)`. The dry run
must report that no selector changes facet.

### Step 3 — Register configuration version `NEXT`

```bash
npx hardhat setConfig --network $NET --factory $GOV --config-id $CONFIG_ID \
  --business-ids "[\"$BUSINESS_ID\"]" --versions "[N+1]"
```

Take `NEXT` from the `ConfigurationSet` event. Check what it routes, with no role lent yet:

```bash
switch --dry-run --simulate-from $GOV --proxy $PROXY --config-version $NEXT \
  --expected-current-version $PREV --expected-facet $PROOF_FACET
```

It must show the Proof selectors moving from `$ORIGINAL_FACET` to `$PROOF_FACET` and nothing
else.

### Step 4 — Switch each pinned proxy

Section 5 with
`TARGET=(--proxy $PROXY --config-version $NEXT --expected-current-version $PREV --expected-facet $PROOF_FACET)`.

---

## 5. Temporary CONFIGURATION_MANAGER_ROLE

Only the governance diamond holds `CONFIGURATION_MANAGER_ROLE` on a proxy and it cannot forward
`setIsbeProxyConfiguration`, so a proxy admin lends the role to the operator for one switch and
takes it back. The role lets its holder point the proxy at any configuration: lend it to one
account, for one switch, and prove it was returned.

| #   | Who         | Action                                                                                        | Expect                        |
| --- | ----------- | --------------------------------------------------------------------------------------------- | ----------------------------- |
| R1  | anyone      | `npx hardhat getRoleMembers --network $NET --diamond <proxy> --role $CM_ROLE`                 | `$GOV` only                   |
| R2  | anyone      | `switch "${TARGET[@]}" --dry-run --simulate-from $GOV`                                        | the expected plan             |
| R3  | proxy admin | `npx hardhat grantRole --network $NET --diamond <proxy> --role $CM_ROLE --account $OPERATOR`  | one transaction               |
| R4  | operator    | `switch "${TARGET[@]}" --dry-run`                                                             | the same plan                 |
| R5  | operator    | `switch "${TARGET[@]}"`                                                                       | `✅ … now runs … v<target>`   |
| R6  | proxy admin | `npx hardhat revokeRole --network $NET --diamond <proxy> --role $CM_ROLE --account $OPERATOR` | one transaction               |
| R7  | anyone      | as R1, plus `DEFAULT_ADMIN_ROLE` and `HASH_TIMESTAMP_ROLE`                                    | the same members as before R3 |

R3 to R6 run in one sitting, with no pause planned in between. R6 and R7 are mandatory whatever
happened at R4 or R5; the next proxy starts only after R7 has passed.

**If something fails:**

- R2, R4 or R5 refuses before sending, or R5 reverts on chain: the proxy is unchanged
  (confirm with `getIsbeProxyConfiguration`). Run R6 and R7, then investigate.
- R5 is pending: do not send another switch; wait until it is mined or dropped.
- R5 is mined but its post-checks fail (`⛔ … Roll back now`): run the rollback command it
  prints (7.1) **before** R6, while the operator still holds the role. Then R6 and R7.
- R6 reverts with `IsPaused`: whoever paused the proxy unpauses it, R6 is repeated, and the
  pause is restored if it was intended.
- The proxy admin cannot send R6: the operator returns the role with `renounceRole`, or
  another `DEFAULT_ADMIN_ROLE` member revokes it.
- R7 shows other members than before R3: stop, and revoke only what this procedure granted.

---

## 6. Verification

After R7 of every proxy:

1. `getIsbeProxyConfiguration` reports `NEXT`. The `ProxyFactory` index still reports the
   version the proxy was deployed with; it is not updated by `setIsbeProxyConfiguration`.
2. Through the proxy, the Proof selectors resolve to `$PROOF_FACET`, the built-in facets are
   unchanged and `supportsInterface(0xd46be940)` is true.
3. The sampled records of pre-flight step 6 read exactly as before, and a new evidence registers.

---

## 7. Rollback

Configuration and business logic versions are append-only: a rollback moves proxies and
deletes nothing. Records written by `ProofFacet` stay readable by the original facet (same
storage layout).

### 7.1 Pinned proxies

Section 5 with
`TARGET=(--proxy <proxy> --config-version $PREV --expected-current-version $NEXT --expected-facet $ORIGINAL_FACET)`.
`PREV` still routes the original facet, so nothing is redeployed.

### 7.2 Proxies on configuration version 0

Registering a configuration that names the original business version **does not** roll them
back: it routes the latest business logic, `ProofFacet` (section 1). Instead:

- **(a) Pin the proxy to `PREV`** (preferred; needs its admin): section 5 with
  `TARGET=(--proxy <proxy> --config-version $PREV --expected-current-version 0 --expected-facet $ORIGINAL_FACET)`.
- **(b) Without the proxy's admin**: deploy the original bytecode again
  (`test/fixtures/legacy/EvidenceRegistryFacet.json`) as business version `N+2`, then register a
  new configuration version with it. Every proxy on version 0 follows it; pinned proxies do not.
  Check that its runtime code equals the original facet's and that its facets differ from
  `PREV` only in the Proof facet's address.

Both paths, and the one that does not work, are tested in `test/ProofUpgrade.spec.ts`.

---

## 8. Blockscout verification

Verify `ProofFacet` **at `$PROOF_FACET`**, the facet address from step 1, not at the proxy:
the proxy's code does not change. The facet is created internally by the governance diamond,
without constructor arguments.

1. Generate the Standard JSON Input from the frozen build-info (step 0):

    ```bash
    npx hardhat blockscout:generate --contract contracts/proof/ProofFacet.sol:ProofFacet \
      --build-info $BUILD_INFO --output verify/ProofFacet.standard-input.json
    ```

    It prints the compiler (`v0.8.28+commit.7893614a`), optimizer (`runs: 1000`) and EVM version
    (`istanbul`). Use the same file, with the same SHA-256, on every network.

2. In Blockscout, open `$PROOF_FACET` → _Verify & Publish_ → **Solidity (Standard JSON input)**,
   compiler `v0.8.28+commit.7893614a`, contract `contracts/proof/ProofFacet.sol:ProofFacet`,
   upload the file.

3. Check it through the API:

    ```bash
    curl -s $BLOCKSCOUT/api/v2/smart-contracts/$PROOF_FACET \
      | jq '{is_verified, is_fully_verified, name, compiler_version, optimization_runs, evm_version}'
    ```

    Expect `is_verified` and `is_fully_verified` true (a partial match means a different
    build-info) and `name: "ProofFacet"`.

The original facet keeps its existing verification as `EvidenceRegistryFacet`; check it is
still verified, since it is the rollback target. See also
[`tasks/blockscout/README.md`](../../tasks/blockscout/README.md).
