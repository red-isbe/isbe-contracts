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
import { getAddress, isHexString, ZeroAddress, ZeroHash } from 'ethers'
import type { Provider } from 'ethers'
import type { ISignatureProvider } from '../../tasks/deployment/providers/ISignatureProvider'
import { DEFAULT_TX_GAS_LIMIT } from '../../utils/constants'

import { RegistryOperationError, describeRegistryError } from './errors'
export { RegistryOperationError, describeRegistryError } from './errors'

/** Add a controller through the use-case proxy and return its confirmed event. */
export async function addController(
    diamond: string,
    domainId: string,
    did: string,
    rpc: Provider,
    signing: ISignatureProvider,
    log: (message: string) => void = () => {}
) {
    const proxy = getAddress(diamond)
    if (proxy === ZeroAddress)
        throw new Error('Expected a nonzero proxy address')
    if (typeof domainId !== 'string' || domainId.length === 0)
        throw new Error('Expected a nonempty domain identifier')
    if (!isHexString(did, 32) || did === ZeroHash)
        throw new Error('Expected a nonzero bytes32 controller DID')
    if ((await rpc.getCode(proxy)) === '0x')
        throw new Error(
            `No contract deployed at ${proxy} on the selected network`
        )

    const { DomainsRegistryFacet__factory } =
        await import('../../typechain-types')
    const registry = DomainsRegistryFacet__factory.connect(proxy, rpc)
    const account = getAddress(await signing.getAddress())
    // Check permissions, pause state and duplicate membership before submitting.
    const context = `DomainsRegistry.addController at ${proxy} (domainId=${JSON.stringify(domainId)}, did=${JSON.stringify(did)}, account=${account})`
    try {
        await registry.addController.staticCall(domainId, did, {
            from: account,
        })
    } catch (error) {
        let diagnostic = ''
        // Some nodes omit revert bytes. Report independently observed state,
        // without claiming it proves the cause (permissions/pause may also fail).
        try {
            if (await registry.isController(domainId, did))
                diagnostic =
                    ' Current state: this DID is already an active controller of this domain (ControllerAlreadyActive condition).'
        } catch {
            /* Preserve the original failure if the diagnostic read fails. */
        }
        throw new RegistryOperationError(
            `${context}: simulation failed.${diagnostic} No transaction sent.`,
            describeRegistryError(error, registry.interface)
        )
    }
    const tx = await signing
        .sendTransaction({
            to: proxy,
            data: registry.interface.encodeFunctionData('addController', [
                domainId,
                did,
            ]),
            gasLimit: DEFAULT_TX_GAS_LIMIT,
        })
        .catch((error: unknown) => {
            throw new RegistryOperationError(
                `${context}: submission failed.`,
                describeRegistryError(error, registry.interface)
            )
        })
    log(`DomainsRegistry.addController submitted: ${tx.hash}`)
    const receipt = await (
        signing.getCurveType() === 'secp256r1'
            ? signing.waitForTransaction(tx.hash)
            : tx.wait()
    ).catch((error: unknown) => {
        throw new RegistryOperationError(
            `${context}: confirmation failed for ${tx.hash}. Check the receipt before retrying.`,
            describeRegistryError(error, registry.interface)
        )
    })
    if (!receipt)
        throw new Error(
            `No receipt for ${tx.hash}; inclusion is unconfirmed. Check the receipt before retrying.`
        )
    if (receipt.status !== 1)
        throw new Error(`DomainsRegistry.addController reverted: ${tx.hash}`)

    for (const entry of receipt.logs) {
        if (getAddress(entry.address) !== proxy) continue
        const parsed = registry.interface.parseLog(entry)
        if (
            parsed?.name === 'ControllerAdded' &&
            parsed.args.domainId === domainId &&
            parsed.args.did === did.toLowerCase() &&
            getAddress(parsed.args.actor) === account
        ) {
            return {
                proxy,
                domainId,
                did,
                actor: account,
                timestamp: parsed.args.timestamp as bigint,
                transactionHash: tx.hash,
                blockNumber: receipt.blockNumber,
            }
        }
    }
    throw new Error(
        `Transaction ${tx.hash} succeeded but the expected ControllerAdded event is missing. Inspect the receipt before retrying.`
    )
}
