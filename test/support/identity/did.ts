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
import { ethers, network } from 'hardhat'
import type { SignatureLike, TypedDataDomain, TypedDataField } from 'ethers'
import { randomBytes32, randomString, randomInt } from '../generators'

/**
 * DID-specific random data generators and proof utilities
 */

/**
 * Generate a random DID string
 * @returns A random DID identifier (bytes32)
 */
export function randomDid(): string {
    return randomBytes32()
}

/**
 * Derive a DID from a proof (65-byte signature)
 * DID = [1 version byte (0x00) | last 19 bytes of proof | 12 zero bytes]
 * (matches the encoding produced by did-isbe-registry)
 *
 * @param proof - The 65-byte serialized signature (0x-prefixed hex)
 * @returns bytes32 DID hex string
 */
export function proofToDid(proof: string): string {
    const proofClean = proof.startsWith('0x') ? proof.slice(2) : proof
    const payload = proofClean.slice(-38) // last 19 bytes = 38 hex chars
    const versionByte = '00' // did:isbe version byte
    const zeroSuffix = '0'.repeat(24) // 12 zero bytes = 24 hex chars
    return '0x' + versionByte + payload + zeroSuffix
}

/**
 * EIP-712 types of the DID creation proof that insertFirstDidDocument and
 * insertDidDocument require. Must match _DID_CREATION_PROOF_TYPEHASH in the DID registry.
 */
export const DID_CREATION_PROOF_TYPES = {
    DidCreationProof: [
        { name: 'publicKey', type: 'bytes' },
        { name: 'chainId', type: 'uint256' },
    ],
}

/**
 * EIP-712 domain of the DID creation proof: name '0x15BE', version '1' and the diamond,
 * WITHOUT chainId (it goes in the message, so wallets can sign from any network).
 * @param verifyingContract - Address of the diamond that hosts the DID registry
 */
export function didCreationDomain(verifyingContract: string): TypedDataDomain {
    return { name: '0x15BE', version: '1', verifyingContract }
}

/** Chain id of the Hardhat network the tests run on */
function testChainId(): bigint {
    return BigInt(network.config.chainId ?? 31337)
}

/**
 * Generate the DID creation proof: an EIP-712 signature made with the DID's control key
 * over DidCreationProof(publicKey, chainId) in the domain of the diamond that hosts the registry.
 * The DID is derived from this signature (see proofToDid), so the same key gives a different
 * DID on each network and diamond.
 *
 * @param wallet - Wallet with signingKey (the DID's control key)
 * @param verifyingContract - Diamond (address or contract) where the DID is registered
 * @param chainId - Chain id (default: the Hardhat network's)
 * @param publicKey - Public key exactly as it is sent to the contract (default: the 65-byte key)
 * @returns proof hex string (65 bytes, 0x-prefixed)
 */
export function generateProof(
    wallet: {
        signingKey: {
            publicKey: string
            sign: (digest: string) => SignatureLike
        }
    },
    verifyingContract: string | { target: unknown },
    chainId: bigint = testChainId(),
    publicKey: string = wallet.signingKey.publicKey
): string {
    const digest = ethers.TypedDataEncoder.hash(
        didCreationDomain(verifyingContractAddress(verifyingContract)),
        DID_CREATION_PROOF_TYPES,
        { publicKey, chainId }
    )
    return ethers.Signature.from(wallet.signingKey.sign(digest)).serialized
}

/**
 * Generate the pre-EIP-712 proof: a bare signature over keccak256(publicKey).
 * The registry no longer accepts it; kept only to test that it is rejected.
 */
export function generateLegacyProof(wallet: {
    signingKey: {
        publicKey: string
        sign: (digest: string) => SignatureLike
    }
}): string {
    const message = ethers.keccak256(wallet.signingKey.publicKey)
    return ethers.Signature.from(wallet.signingKey.sign(message)).serialized
}

/**
 * Generate an ERC-191 (`personal_sign`) signature over keccak256(publicKey).
 * The registry no longer accepts it; kept only to test that it is rejected.
 */
export async function generateEip191Proof(wallet: {
    signingKey: { publicKey: string }
    signMessage: (message: Uint8Array) => Promise<string>
}): Promise<string> {
    const message = ethers.keccak256(wallet.signingKey.publicKey)
    return await wallet.signMessage(ethers.getBytes(message))
}

function verifyingContractAddress(
    verifyingContract: string | { target: unknown }
): string {
    return typeof verifyingContract === 'string'
        ? verifyingContract
        : String(verifyingContract.target)
}

/**
 * EIP-712 types of the key ownership proof that addVerificationMethod and
 * rollVerificationMethod require for keys of the network curve.
 * Must match _KEY_OWNERSHIP_PROOF_TYPEHASH in the DID registry.
 */
export const KEY_OWNERSHIP_PROOF_TYPES = {
    KeyOwnershipProof: [
        { name: 'did', type: 'bytes32' },
        { name: 'vMethodId', type: 'bytes32' },
        { name: 'publicKey', type: 'bytes' },
    ],
}

/**
 * EIP-712 domain of the ISBE diamond (same as the TSR): name '0x15BE', version '1'
 * @param chainId - Chain where the proof will be used
 * @param verifyingContract - Address of the diamond that hosts the DID registry
 */
export function isbeDomain(
    chainId: bigint,
    verifyingContract: string
): TypedDataDomain {
    return { name: '0x15BE', version: '1', chainId, verifyingContract }
}

/**
 * Generate the proof that the holder of a key agrees to add it to a DID:
 * an EIP-712 signature made with that key over KeyOwnershipProof(did, vMethodId, publicKey)
 *
 * @param wallet - Wallet that holds the private key of the key being added
 * @param did - DID that receives the key (bytes32)
 * @param vMethodId - Verification method identifier (bytes32)
 * @param publicKey - Public key exactly as it is sent to the contract (64 or 65 bytes)
 * @param domain - EIP-712 domain, see isbeDomain
 * @returns proof hex string (65 bytes, 0x-prefixed)
 */
export async function generateKeyOwnershipProof(
    wallet: {
        signTypedData: (
            domain: TypedDataDomain,
            types: Record<string, TypedDataField[]>,
            value: Record<string, unknown>
        ) => Promise<string>
    },
    did: string,
    vMethodId: string,
    publicKey: string,
    domain: TypedDataDomain
): Promise<string> {
    return await wallet.signTypedData(domain, KEY_OWNERSHIP_PROOF_TYPES, {
        did,
        vMethodId,
        publicKey,
    })
}

/**
 * Generate a random verification method ID
 * @returns A random verification method identifier
 */
export function randomVerificationMethodId(): string {
    return randomString(12)
}

/**
 * Generate a random base document string
 * @returns A random base document string
 */
export function randomBaseDocument(): string {
    return randomString(20)
}

/**
 * Generate random timestamp pair (notBefore/notAfter)
 * @param duration Duration between timestamps in seconds (default: 1 year)
 * @returns Object with notBefore and notAfter bigint values
 */
export function randomTimestampPair(duration: bigint = 31536000n): {
    notBefore: bigint
    notAfter: bigint
} {
    const notBefore = (randomInt() % (BigInt(Date.now()) / 1000n)) + 1n
    const notAfter = notBefore + duration
    return { notBefore, notAfter }
}
