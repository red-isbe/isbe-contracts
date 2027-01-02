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
import type { ContractTransactionResponse, BaseContract } from 'ethers'
import { TransactionError, getErrorMessage } from '../../utils/errors'
import { validateRequired, validateNonEmpty } from './validation'

/**
 * Extracts and returns a specific event from a transaction receipt
 *
 * @param eventName - Name of the event to extract
 * @param tx - Transaction response containing the receipt
 * @param contract - Contract instance for parsing logs
 * @returns The parsed event log
 * @throws {ValidationError} When required parameters are invalid
 * @throws {TransactionError} When transaction or event parsing fails
 *
 * @example
 * ```typescript
 * const event = await getEvent('Transfer', transferTx, erc20Contract)
 * console.log('Transfer event:', event.args)
 * ```
 */
export async function getEvent(
    eventName: string,
    tx: ContractTransactionResponse,
    contract: BaseContract,
    timeoutMs?: number
) {
    // Validate inputs
    validateRequired(eventName, 'eventName')
    validateNonEmpty(eventName, 'eventName')
    validateRequired(tx, 'transaction')
    validateRequired(contract, 'contract')

    let receipt
    try {
        receipt = await tx.wait(1, timeoutMs)
    } catch (error) {
        if (
            error &&
            typeof error === 'object' &&
            'code' in error &&
            error.code === 'TIMEOUT'
        ) {
            throw new Error(
                `No receipt for ${eventName} transaction ${tx.hash} after ${timeoutMs} ms. Inclusion is unconfirmed; check eth_getTransactionReceipt before retrying.`
            )
        }
        throw TransactionError.withContext(
            `Failed to wait for transaction: ${getErrorMessage(error)}`,
            tx.hash,
            0
        )
    }

    if (!receipt) {
        throw new TransactionError(
            'Transaction receipt is null - transaction may have failed',
            tx.hash
        )
    }

    let event = null
    const parseErrors: string[] = []

    for (let i = 0; i < receipt.logs.length; i++) {
        const log = receipt.logs[i]
        try {
            const parsed = contract.interface.parseLog(log)
            if (parsed && parsed.name === eventName) {
                event = parsed
                break
            }
        } catch (error) {
            // Collect parse errors but don't fail immediately
            // Some logs might be from other contracts
            parseErrors.push(`Log ${i}: ${getErrorMessage(error)}`)
        }
    }

    if (!event) {
        const errorMessage =
            parseErrors.length > 0
                ? `Event '${eventName}' not found in transaction receipt. Parse errors encountered: ${parseErrors.join('; ')}`
                : `Event '${eventName}' not found in transaction receipt. No matching events found in ${receipt.logs.length} logs.`

        throw TransactionError.withContext(
            errorMessage,
            tx.hash,
            receipt.blockNumber
        )
    }

    return event
}
