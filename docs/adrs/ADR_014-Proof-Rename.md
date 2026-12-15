# ADR_014: Rename the EvidenceRegistry use case to Proof, keeping its on-chain identifiers

## Table of Contents

1. [Status](#1-status)
2. [Context](#2-context)
3. [Decision](#3-decision)
4. [Identifiers that keep their values](#4-identifiers-that-keep-their-values)
5. [What is renamed](#5-what-is-renamed)
6. [Alternatives considered](#6-alternatives-considered)
7. [Consequences](#7-consequences)
8. [Verification](#8-verification)
9. [References](#9-references)

---

## 1. Status

**Implemented** (ISBEMAIN-282). The source is renamed; no network has been upgraded yet. The
upgrade of the deployed proxies follows
[`docs/deployments/Proof-Upgrade-Procedure.md`](../deployments/Proof-Upgrade-Procedure.md).

---

## 2. Context

The evidence registry use case (a diamond facet behind one `IsbeProxy` per deployment) was
renamed from HashTimestampV2 to EvidenceRegistry in `091e462`. That rename was breaking on
purpose: it introduced a new business id, configuration id and storage slot, because nothing
depended on the old ones yet.

That is no longer true. EvidenceRegistry is deployed on DEV, PRE and PRO, and two products read
and write it through fixed proxy addresses:

- [`red-isbe/isbe-proof`](https://github.com/red-isbe/isbe-proof) (formerly isbe-stamp), which
  registers evidence and probes the contract in its setup wizard.
- [`red-isbe/isbe-evidence-verifier`](https://github.com/red-isbe/isbe-evidence-verifier),
  which reads records and filters `EvidenceRegistered` logs to verify evidence.

Both embed a human-readable ABI and `HASH_TIMESTAMP_ROLE`; neither depends on the
`@red-isbe/isbe-contracts` package. The product is now called **ISBE Proof**, and this
repository should use that name.

A use case proxy resolves its facets from the governance diamond (`0x…15BE`) through the pair
(configuration id, configuration version) kept in its own storage. A configuration version lists
(business id, business logic version) pairs, and each business logic version is a facet
deployed by `BusinessLogicFactory`. The evidence records live in the proxy's storage, at a fixed
slot.

---

## 3. Decision

Rename every Solidity type, file, directory, TypeScript constant, script, test and document from
EvidenceRegistry to Proof, and **keep every value that exists on-chain or that a consumer
relies on**. `ProofFacet` is the same contract under another name: its ABI is identical to
`EvidenceRegistryFacet`'s and its runtime bytecode differs only in the metadata hash.

Because the business id is kept, `ProofFacet` is deployed as a new version of the existing
business logic, and each existing proxy is switched to a configuration version that points to it
with `IsbeCutFacet.setIsbeProxyConfiguration`. The proxy keeps its address, storage, roles and
history. The governance diamond's own facets do not change.

---

## 4. Identifiers that keep their values

The preimages of the hashed identifiers still say `evidence.registry`. That is intentional: the
values below are what the deployed proxies and the consumers know, and a hash cannot be renamed
without changing it. **Do not "fix" these preimages.**

| Identifier                                                      | Value                                                                      | Preimage                                         | Why it keeps its value                                                                                                                                                                                                                                                                                                                              |
| --------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Storage position (`_PROOF_STORAGE_POSITION`)                    | `0xf5005262d03e93ddee6a4547981e493a5a05d3648c172dd0242b3bd391f1a720`       | `isbe.contracts.evidence.registry.storage`       | Every record ever registered lives at this slot in each proxy. A facet that reads another slot sees an empty registry, and the records cannot be moved: records are keyed by hash and there is no list of registered hashes to iterate, so no migration could find them all. This is the one identifier that can never change for a deployed proxy. |
| Business id (`_PROOF_RESOLVER_KEY`)                             | `0xb84a16ff9aa61d5a1a2bad20063e6d47a6aee28c520725df3ab67aeae341896e`       | `isbe.contracts.evidence.registry.resolver.key`  | `BusinessLogicFactory` versions logic per business id and checks it against the facet's `businessIdIntrospection()`. Keeping it makes `ProofFacet` version N+1 of the same logic: the history of versions is one lineage, the new configuration differs from the old one in one version number, and rollback is going back one version.             |
| Configuration id (`CONFIGURATION_IDS.PROOF`)                    | `0xcee7d53a561de6a5a6ff563b9b446fbd1d645a36626446642f77ce9c754656d4`       | `isbe.contracts.configuration.evidence.registry` | Each proxy stores it, and the `ProxyFactory` indexes proxies by it. A new id would leave every existing proxy indexed under the old one, would not reach proxies that follow the latest version (version 0), and would make the upgrade a change of configuration instead of a new version of the same one.                                         |
| `HASH_TIMESTAMP_ROLE`                                           | `0x3bb8341caefb6dc4800c130d6d6d2789f8c4e534bc168ff9a7eda2e2831a721f`       | `HASH_TIMESTAMP_ROLE`                            | Role members are stored in each proxy by role id. Both consumers grant and check this value.                                                                                                                                                                                                                                                        |
| Functions, events, errors and `EvidenceRecord`                  | unchanged names and signatures                                             | —                                                | Selectors, event topics and error selectors are derived from them. The consumers' ABIs call these selectors, and the verifier filters historical logs by `EvidenceRegistered`'s topic: a new topic would split the history in two.                                                                                                                  |
| ERC-165 interface id of `IProof` (formerly `IEvidenceRegistry`) | `0xd46be940`                                                               | XOR of the ten selectors                         | Follows from the selectors. `supportsInterface` keeps answering for the same id.                                                                                                                                                                                                                                                                    |
| `ProofStorage` layout                                           | `records`, `didsByHash`, `accountRecords`, `accountsByHash`, in that order | —                                                | Only the struct's name changes. Field order and types are the storage layout.                                                                                                                                                                                                                                                                       |

---

## 5. What is renamed

| Before                                                                             | After                                            |
| ---------------------------------------------------------------------------------- | ------------------------------------------------ |
| `contracts/evidenceregistry/`                                                      | `contracts/proof/`                               |
| `IEvidenceRegistry`, `EvidenceRegistry`                                            | `IProof`, `Proof`                                |
| `EvidenceRegistryInternal`, `EvidenceRegistryFacet`                                | `ProofInternal`, `ProofFacet`                    |
| `EvidenceRegistryStorage`, `_evidenceRegistryStorage()`                            | `ProofStorage`, `_proofStorage()`                |
| `_EVIDENCE_REGISTRY_RESOLVER_KEY`, `_EVIDENCE_REGISTRY_STORAGE_POSITION`           | `_PROOF_RESOLVER_KEY`, `_PROOF_STORAGE_POSITION` |
| `EVIDENCE_REGISTRY` keys in `tasks/deployment/constants/` and `utils/constants.ts` | `PROOF`                                          |
| Deployment profile description `Evidence Registry Service`                         | `Proof Service`                                  |
| `scripts/local/deployEvidenceRegistryForEntity.ts`                                 | `scripts/local/deployProofForEntity.ts`          |
| `test/EvidenceRegistry.spec.ts`                                                    | `test/Proof.spec.ts`                             |

Nothing else changes: no function, check, event or storage access is added or removed.

The following names live outside this repository and are left as they are; renaming them is a
decision for the consumers:

- `EVIDENCE_CONTRACT_ADDRESS`, the variable `deployProofForEntity` prints and both consumers read.
- The DID document service type `ISBEEvidenceRegistry`, which identifies the service in
  published DID documents.

---

## 6. Alternatives considered

1. **New identifiers, redeploy** (what `091e462` did). Rejected: the records stay in the old
   proxies, the consumers' fixed addresses would have to change, and the new proxies would
   start empty.
2. **Rename only the documentation.** Rejected: the code would keep a name the product no
   longer uses, which is what ISBEMAIN-282 asks to remove.
3. **Keep `EvidenceRegistryFacet` as a deprecated alias of `ProofFacet`.** Rejected: two
   artifacts with the same business id and bytecode would be deployable, and the deployment
   profiles would have to choose between them. The original artifact is kept frozen in
   `test/fixtures/legacy/EvidenceRegistryFacet.json`, for tests only.

---

## 7. Consequences

**Positive**

- Existing proxies upgrade in place: same address, records, roles, events and ABI. The
  consumers need no change to keep working.
- Rollback is switching the proxy back to the previous configuration version, which is
  immutable and still registered: no redeploy.

**Negative**

- The preimages say `evidence.registry` while the code says Proof. Comments at each constant
  and this ADR explain why.
- The fully qualified name changes to `contracts/proof/ProofFacet.sol:ProofFacet`. Facets
  already verified on Blockscout keep the old name; the new version is verified with the new
  one.
- Deploying `ProofFacet` creates a new business logic version that is functionally identical
  to the previous one. It exists so that the deployed facet carries the new name and metadata.

**Found while doing this** (detailed in the upgrade procedure, not changed here)

- The `ProxyFactory` index (`getConfigurationByProxy`, `getDeployedProxiesByConfiguration`) is
  written once, at deployment, and does not follow `setIsbeProxyConfiguration`.
- Proxies deployed on configuration version 0 follow every new configuration version at once.
- A business version 0 in a configuration resolves to the latest version when the
  configuration is registered, but `getConfiguration` keeps reporting 0.
- `setConfiguration` adds the built-in proxy facets (pause, access control, access control
  DID, cut, loupe) at their latest versions. A new configuration version made for `ProofFacet`
  also upgrades any built-in facet that has a newer version; the procedure checks for it.
- `CONFIGURATION_MANAGER_ROLE` on a proxy is held only by the factory, and the governance
  diamond has no function that forwards `setIsbeProxyConfiguration`: a proxy admin has to
  grant the role to the operator for the switch.

---

## 8. Verification

- `test/ProofUpgrade.spec.ts` deploys the frozen original facet, registers evidence through
  both flows, upgrades the same proxy to `ProofFacet` and checks that historical and new
  records, events, permissions, duplicates, parent chaining, pagination and rollback behave as
  before. It also checks every identifier in section 4 against its preimage.
- `test/Proof.spec.ts` is the former `EvidenceRegistry.spec.ts`, unchanged apart from names.

---

## 9. References

- Jira: ISBEMAIN-282
- [`docs/deployments/Proof-Upgrade-Procedure.md`](../deployments/Proof-Upgrade-Procedure.md)
- `091e462` — refactor!: rename the HashTimestampV2 use case to EvidenceRegistry
- [ADR_003 — Custom Configuration IDs](ADR_003-CustomConfigurationIDs.md)
