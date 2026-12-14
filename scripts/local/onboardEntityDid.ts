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

/**
 * LOCAL TEST NETWORKS ONLY (ISBECORE-285). Plays the part of the ISBE DID API on a local
 * network so the evidence agent can be tested end to end with a real entity DID:
 *   1. registers the entity DID produced by did-gen (deployer with DID_REGISTRY_ROLE),
 *   2. funds the entity founder key so it can send its own transactions,
 *   3. (only with REGISTER_SERVICE_DID=1) as the entity (its founder key, the DID
 *      controller), registers the docker public key as a Service DID (did:isbe:svc) of the
 *      entity. The entity DID gets no extra verification method: the gateway acts as a
 *      service the entity controls. SERVICE_ENDPOINT, when set, is published in the service
 *      document; nothing else (no PDFs) is published.
 *      By default step 3 is left out so it can be done by hand (ISBE Proof, isbe-proof:
 *      setup assistant, step 3); the script then prints the founder address and DID it needs.
 * Every step is skipped when already done, so the script can be rerun safely.
 * Refuses to run against an RPC that is not local.
 *
 *   did-gen did --keystore ./identity.keystore.json --modelDeploy uc-pre --json
 *   ISBE_URL=http://127.0.0.1:8545 \
 *   ENTITY_DID=did:isbe:uc-pre:z1... ENTITY_PUBLIC_KEY=0x04... ENTITY_PROOF=0x... \
 *   ENTITY_KEYSTORE=./identity.keystore.json ENTITY_KEYSTORE_PASSWORD_FILE=./identity.password \
 *   [FACTORY=0x...15BE] [FUND_ETH=1] [VALIDITY_DAYS=365] \
 *   [REGISTER_SERVICE_DID=1 DOCKER_PUBLIC_KEY=0x04... \
 *    [SERVICE_LABEL=evidence-gateway] [SERVICE_ENDPOINT=https://...]] \
 *   npx hardhat run scripts/local/onboardEntityDid.ts --network isbe
 */
import { readFileSync } from 'node:fs'
import { ethers, network } from 'hardhat'
import type { IServiceDidRegistry } from '../../typechain-types'

const DID_REGISTRY_ROLE =
    '0xaf2da20f2930ba6162489e7dc51c672f0482cbdc3b62d16063683f2d23f0a973'
const SECP_256_K1 = 1
const LOCAL_HOSTS = new Set([
    '127.0.0.1',
    'localhost',
    'host.docker.internal',
    '[::1]',
])

async function main() {
    assertLocalNetwork()
    const didText = requiredEnv('ENTITY_DID')
    const did = toDidBytes32(didText)
    const proof = requiredEnv('ENTITY_PROOF')
    const registerService = process.env.REGISTER_SERVICE_DID === '1'
    const factoryAddress = ethers.getAddress(
        process.env.FACTORY ?? '0x00000000000000000000000000000000000015BE'
    )
    const entityPublicKey = ethers.SigningKey.computePublicKey(
        requiredEnv('ENTITY_PUBLIC_KEY'),
        false
    )
    const fundWei = ethers.parseEther(process.env.FUND_ETH ?? '1')
    const validitySeconds =
        Number(process.env.VALIDITY_DAYS ?? '365') * 24 * 60 * 60

    if (proofToDid(proof) !== did) {
        throw new Error(
            `ENTITY_DID does not derive from ENTITY_PROOF: use the three values of the same did-gen run`
        )
    }

    const [deployer] = await ethers.getSigners()
    if (deployer === undefined)
        throw new Error('No signer: set ACCOUNTS for this network')
    const founder = (
        await ethers.Wallet.fromEncryptedJson(
            readFileSync(requiredEnv('ENTITY_KEYSTORE'), 'utf8'),
            readFileSync(
                requiredEnv('ENTITY_KEYSTORE_PASSWORD_FILE'),
                'utf8'
            ).trim()
        )
    ).connect(ethers.provider)
    if (founder.address !== ethers.computeAddress(entityPublicKey)) {
        throw new Error(
            `ENTITY_KEYSTORE (${founder.address}) is not the key of ENTITY_PUBLIC_KEY`
        )
    }

    const registry = await ethers.getContractAt(
        'DidDocumentDetailedFacet',
        factoryAddress,
        deployer
    )
    const query = await ethers.getContractAt(
        'DidRegistryQueryFacet',
        factoryAddress
    )
    const services = await ethers.getContractAt(
        'IServiceDidRegistry',
        factoryAddress,
        founder
    )
    const registryViews = new ethers.Contract(
        factoryAddress,
        ['function hasRole(bytes32 role, address account) view returns (bool)'],
        ethers.provider
    )
    console.log(
        `chainId ${(await ethers.provider.getNetwork()).chainId}, registry ${factoryAddress}`
    )
    console.log(`entity ${didText} (${did}), founder ${founder.address}`)

    const now = BigInt((await ethers.provider.getBlock('latest'))!.timestamp)
    const notAfter = now + BigInt(validitySeconds)

    const registeredDid = await query.didOf(founder.address)
    if (registeredDid === did) {
        console.log('Entity DID already registered')
    } else if (registeredDid !== ethers.ZeroHash) {
        throw new Error(
            `The founder key already belongs to another DID (${registeredDid})`
        )
    } else {
        if (
            !(await registryViews.hasRole(DID_REGISTRY_ROLE, deployer.address))
        ) {
            throw new Error(
                `Deployer ${deployer.address} lacks DID_REGISTRY_ROLE`
            )
        }
        // The proof is only checked when the DID still has to be registered: an entity
        // registered before ISBECORE-593 keeps the DID of its old-format proof.
        const { chainId } = await ethers.provider.getNetwork()
        const founderPublicKey = proofPublicKey(
            entityPublicKey,
            proof,
            chainId,
            factoryAddress
        )
        console.log('Registering the entity DID...')
        await (
            await registry.insertFirstDidDocument(
                did,
                JSON.stringify({
                    '@context': 'https://www.w3.org/ns/did/v1',
                    id: didText,
                }),
                ethers.id(`${didText}#founder`),
                proof,
                founderPublicKey,
                SECP_256_K1,
                now,
                notAfter,
                ''
            )
        ).wait()
    }

    if ((await ethers.provider.getBalance(founder.address)) < fundWei) {
        console.log(
            `Funding the founder key with ${ethers.formatEther(fundWei)} ETH...`
        )
        await (
            await deployer.sendTransaction({
                to: founder.address,
                value: fundWei,
            })
        ).wait()
    }

    if (!registerService) {
        console.log('\n=== Entity DID registered and founder funded ===')
        console.log(`ENTITY_DID=${didText}`)
        console.log(`ENTITY_DID_BYTES32=${did}`)
        console.log(`FOUNDER_ADDRESS=${founder.address}`)
        console.log(
            `FOUNDER_BALANCE=${ethers.formatEther(await ethers.provider.getBalance(founder.address))} ETH`
        )
        console.log(
            '\nService DID not registered: do step 3 of the ISBE Proof setup assistant by hand' +
                ' (or rerun with REGISTER_SERVICE_DID=1 DOCKER_PUBLIC_KEY=0x04...).'
        )
        return
    }

    const dockerPublicKey = ethers.SigningKey.computePublicKey(
        requiredEnv('DOCKER_PUBLIC_KEY'),
        false
    )
    const dockerAddress = ethers.computeAddress(dockerPublicKey)
    console.log(`docker ${dockerAddress}`)

    let serviceDid = await findActiveService(services, did, dockerAddress)
    if (serviceDid !== null) {
        console.log('Docker key already the key of an active Service DID')
    } else {
        // The registry rejects a key already bound to an organisational DID.
        const boundTo = await query.didOf(dockerAddress)
        if (boundTo !== ethers.ZeroHash) {
            throw new Error(
                `The docker key is a verification method of DID ${boundTo}: use a fresh key for the Service DID`
            )
        }
        const label = process.env.SERVICE_LABEL ?? 'evidence-gateway'
        const endpoint = process.env.SERVICE_ENDPOINT
        const args = [
            did,
            dockerPublicKey,
            SECP_256_K1,
            ethers.id(label),
            notAfter,
        ] as const
        console.log(
            `Registering the docker key as Service DID "${label}" (signed by the entity)...`
        )
        const tx =
            endpoint === undefined || endpoint === ''
                ? await services.registerServiceDid(...args)
                : await services.registerServiceDidWithDocument(
                      ...args,
                      JSON.stringify({
                          service: [
                              {
                                  id: `#${label}`,
                                  type: 'EvidenceGateway',
                                  serviceEndpoint: endpoint,
                              },
                          ],
                      })
                  )
        const receipt = await tx.wait()
        for (const log of receipt?.logs ?? []) {
            const parsed = services.interface.parseLog(log)
            if (parsed?.name === 'ServiceDidRegistered')
                serviceDid = parsed.args.serviceDid as string
        }
        if (serviceDid === null)
            throw new Error('ServiceDidRegistered event not found')
    }

    const record = await services.getServiceDid(serviceDid)
    const active = await services.isServiceDidActive(serviceDid)
    console.log('\n=== Entity DID and Service DID ready ===')
    console.log(`ENTITY_DID=${didText}`)
    console.log(
        `SERVICE_DID=${didText.replace(/^did:isbe:/, 'did:isbe:svc:')}:${record.nonce}`
    )
    console.log(`SERVICE_DID_BYTES32=${serviceDid}`)
    console.log(`DOCKER_ADDRESS=${dockerAddress}`)
    console.log(
        `service active: ${active}, key matches docker: ${(await services.signingKeyAddressOf(serviceDid)) === dockerAddress}`
    )
    if (!active) process.exitCode = 1
}

/** Active Service DID of the entity whose current key is the docker key, if any. */
async function findActiveService(
    services: IServiceDidRegistry,
    did: string,
    dockerAddress: string
): Promise<string | null> {
    const pageSize = 100n
    for (let page = 1n; ; page++) {
        const [items, total] = await services.getServiceDidsByController(
            did,
            page,
            pageSize
        )
        for (const item of items) {
            const serviceDid = await services.computeServiceDid(did, item.nonce)
            if (
                (await services.signingKeyAddressOf(serviceDid)) ===
                    dockerAddress &&
                (await services.isServiceDidActive(serviceDid))
            )
                return serviceDid
        }
        if (page * pageSize >= total) return null
    }
}

/**
 * The registry recovers the proof as the EIP-712 signature of DidCreationProof(publicKey,
 * chainId) in the domain (name '0x15BE', version '1', the diamond), with the key
 * exactly as received (ISBECORE-593). did-gen prints the 65-byte 0x04 form but may sign the
 * 64-byte X||Y form, so the key is sent in whichever form the proof was made for.
 */
function proofPublicKey(
    publicKey: string,
    proof: string,
    chainId: bigint,
    diamond: string
): string {
    const uncompressed = ethers.SigningKey.computePublicKey(publicKey, false)
    const address = ethers.computeAddress(uncompressed)
    const bare = `0x${uncompressed.slice(4)}`
    const domain = { name: '0x15BE', version: '1', verifyingContract: diamond }
    const types = {
        DidCreationProof: [
            { name: 'publicKey', type: 'bytes' },
            { name: 'chainId', type: 'uint256' },
        ],
    }
    for (const candidate of [bare, uncompressed]) {
        const digest = ethers.TypedDataEncoder.hash(domain, types, {
            publicKey: candidate,
            chainId,
        })
        if (ethers.recoverAddress(digest, proof) === address) return candidate
    }
    throw new Error(
        'ENTITY_PROOF is not the DID creation proof of ENTITY_PUBLIC_KEY for this network and diamond'
    )
}

/** DID bytes32 = version byte 0x00 + last 19 bytes of the proof + 12 zero bytes. */
function proofToDid(proof: string): string {
    return `0x00${proof.slice(-38)}${'0'.repeat(24)}`.toLowerCase()
}

/** Accepts the on-chain bytes32 form or did:isbe:<net>:z<base58>, whose 20 bytes are left aligned. */
function toDidBytes32(value: string): string {
    if (/^0x[0-9a-fA-F]{64}$/.test(value)) return value.toLowerCase()
    const match = /^did:isbe:[a-z0-9-]+:z([1-9A-HJ-NP-Za-km-z]+)$/.exec(value)
    if (match === null) throw new Error(`Unsupported DID format: ${value}`)
    const bytes = ethers.toBeHex(ethers.decodeBase58(match[1]!), 20)
    return ethers.zeroPadBytes(bytes, 32).toLowerCase()
}

function assertLocalNetwork() {
    const url = (network.config as { url?: string }).url
    const host = url === undefined ? null : new URL(url).hostname
    if (host === null || !LOCAL_HOSTS.has(host)) {
        throw new Error(
            `Refusing to run against a non-local RPC (${url ?? network.name}): test networks only`
        )
    }
}

function requiredEnv(name: string): string {
    const value = process.env[name]
    if (value === undefined || value === '') throw new Error(`Set ${name}`)
    return value
}

main().catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
})
