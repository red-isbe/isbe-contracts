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
import { isControllerAt } from '../../scripts/domainsregistry/isControllerAt'
import { isController } from '../../scripts/domainsregistry/isController'
import { getControllersAt } from '../../scripts/domainsregistry/getControllersAt'
import { getControllers } from '../../scripts/domainsregistry/getControllers'
import { task } from 'hardhat/config'
import {
    addController,
    RegistryOperationError,
} from '../../scripts/domainsregistry/addController'
import { removeController } from '../../scripts/domainsregistry/removeController'
import { getDomains } from '../../scripts/domainsregistry/getDomains'
import { SignatureProviderFactory } from '../deployment/providers/SignatureProviderFactory'

task('domainregistry:addController', 'Add a controller to a domain')
    .addParam(
        'contractAddress',
        'DomainsRegistry contract address (use-case proxy)'
    )
    .addParam('domainId', 'Case-sensitive domain identifier')
    .addParam('did', 'Controller DID (0x followed by 64 hex digits)')
    .setAction(async ({ contractAddress, domainId, did }, hre) => {
        try {
            const signing = SignatureProviderFactory.create(hre)
            console.log('DomainsRegistry · addController')
            console.log('Network: ' + hre.network.name)
            console.log('Contract address: ' + contractAddress)
            console.log('Account: ' + (await signing.getAddress()))
            const result = await addController(
                contractAddress,
                domainId,
                did,
                hre.ethers.provider,
                signing,
                console.log
            )
            console.log('Controller added successfully')
            console.table({ ...result, timestamp: result.timestamp.toString() })
            return result
        } catch (error: unknown) {
            const reason =
                error instanceof RegistryOperationError
                    ? error.reason
                    : error instanceof Error
                      ? error.message
                      : String(error)
            const code =
                error && typeof error === 'object' && 'code' in error
                    ? ` [${String(error.code)}]`
                    : ''
            // Keep the summary on one terminal line, including multiline RPC errors.
            console.error(
                `\x1b[31mERROR:${code} ${reason.replace(/[\r\n]+/g, ' ')}\x1b[0m`
            )
            throw error
        }
    })

task('domainregistry:removeController', 'Remove a controller from a domain')
    .addParam(
        'contractAddress',
        'DomainsRegistry contract address (use-case proxy)'
    )
    .addParam('domainId', 'Case-sensitive domain identifier')
    .addParam('did', 'Controller DID (0x followed by 64 hex digits)')
    .setAction(async ({ contractAddress, domainId, did }, hre) => {
        try {
            const signing = SignatureProviderFactory.create(hre)
            console.log('DomainsRegistry · removeController')
            console.log('Network: ' + hre.network.name)
            console.log('Contract address: ' + contractAddress)
            console.log('Account: ' + (await signing.getAddress()))
            const result = await removeController(
                contractAddress,
                domainId,
                did,
                hre.ethers.provider,
                signing,
                console.log
            )
            console.log('Controller removed successfully')
            console.table({ ...result, timestamp: result.timestamp.toString() })
            return result
        } catch (error: unknown) {
            const reason =
                error instanceof RegistryOperationError
                    ? error.reason
                    : error instanceof Error
                      ? error.message
                      : String(error)
            const code =
                error && typeof error === 'object' && 'code' in error
                    ? ` [${String(error.code)}]`
                    : ''
            // Keep the summary on one terminal line, including multiline RPC errors.
            console.error(
                `\x1b[31mERROR:${code} ${reason.replace(/[\r\n]+/g, ' ')}\x1b[0m`
            )
            throw error
        }
    })

task('domainregistry:getDomains', 'List registered domains (read-only)')
    .addParam(
        'contractAddress',
        'DomainsRegistry contract address (use-case proxy)'
    )
    .addParam('page', 'One-based page number (uint256 decimal string)')
    .addParam(
        'pageSize',
        'Number of domains per page, from 1 to 100 (uint256 decimal string)'
    )
    .setAction(async ({ contractAddress, page, pageSize }, hre) => {
        try {
            console.log('DomainsRegistry · getDomains (read-only)')
            console.log('Network: ' + hre.network.name)
            console.log('Contract address: ' + contractAddress)
            const result = await getDomains(
                contractAddress,
                page,
                pageSize,
                hre.ethers.provider
            )
            console.log(
                `Page: ${result.page}; page size: ${result.pageSize}; returned: ${result.howMany} of ${result.total}; previous: ${result.prev}; next: ${result.next}`
            )
            if (result.domains.length)
                console.table(result.domains.map((domainId) => ({ domainId })))
            else console.log('No domains found on this page.')
            return result
        } catch (error: unknown) {
            const reason =
                error instanceof RegistryOperationError
                    ? error.reason
                    : error instanceof Error
                      ? error.message
                      : String(error)
            const code =
                error && typeof error === 'object' && 'code' in error
                    ? ` [${String(error.code)}]`
                    : ''
            // Keep the summary on one terminal line, including multiline RPC errors.
            console.error(
                `\x1b[31mERROR:${code} ${reason.replace(/[\r\n]+/g, ' ')}\x1b[0m`
            )
            throw error
        }
    })

task('domainregistry:getControllers', 'getControllers (read-only)')
    .addParam(
        'contractAddress',
        'DomainsRegistry contract address (use-case proxy)'
    )
    .addParam('domainId', 'Case-sensitive domain identifier')
    .addParam('page', 'One-based page number')
    .addParam('pageSize', 'Number of controllers per page, from 1 to 100')
    .setAction(async ({ contractAddress, domainId, page, pageSize }, hre) => {
        try {
            console.log('DomainsRegistry · getControllers (read-only)')
            console.log('Network: ' + hre.network.name)
            console.log('Contract address: ' + contractAddress)
            const result = await getControllers(
                contractAddress,
                domainId,
                page,
                pageSize,
                hre.ethers.provider
            )
            console.log('Domain: ' + domainId)
            console.log(
                `Returned ${result.howMany} of ${result.total}; previous: ${result.prev}; next: ${result.next}`
            )
            if (result.controllers.length)
                console.table(result.controllers.map((did) => ({ did })))
            else console.log('No active controllers on this page.')
            return result
        } catch (error: unknown) {
            const reason =
                error instanceof RegistryOperationError
                    ? error.reason
                    : error instanceof Error
                      ? error.message
                      : String(error)
            const code =
                error && typeof error === 'object' && 'code' in error
                    ? ` [${String(error.code)}]`
                    : ''
            // Keep the summary on one terminal line, including multiline RPC errors.
            console.error(
                `\x1b[31mERROR:${code} ${reason.replace(/[\r\n]+/g, ' ')}\x1b[0m`
            )
            throw error
        }
    })

task('domainregistry:getControllersAt', 'getControllersAt (read-only)')
    .addParam(
        'contractAddress',
        'DomainsRegistry contract address (use-case proxy)'
    )
    .addParam('domainId', 'Case-sensitive domain identifier')
    .addParam(
        'timestamp',
        'Unix timestamp at or before the current block time (uint256 decimal string)'
    )
    .setAction(async ({ contractAddress, domainId, timestamp }, hre) => {
        try {
            console.log('DomainsRegistry · getControllersAt (read-only)')
            console.log('Network: ' + hre.network.name)
            console.log('Contract address: ' + contractAddress)
            const result = await getControllersAt(
                contractAddress,
                domainId,
                timestamp,
                hre.ethers.provider
            )
            console.log('Domain: ' + domainId)
            console.log('Timestamp: ' + result.timestamp)
            if (result.controllers.length)
                console.table(result.controllers.map((did) => ({ did })))
            else console.log('No active controllers found.')
            return result
        } catch (error: unknown) {
            const reason =
                error instanceof RegistryOperationError
                    ? error.reason
                    : error instanceof Error
                      ? error.message
                      : String(error)
            const code =
                error && typeof error === 'object' && 'code' in error
                    ? ` [${String(error.code)}]`
                    : ''
            // Keep the summary on one terminal line, including multiline RPC errors.
            console.error(
                `\x1b[31mERROR:${code} ${reason.replace(/[\r\n]+/g, ' ')}\x1b[0m`
            )
            throw error
        }
    })

task('domainregistry:isController', 'isController (read-only)')
    .addParam(
        'contractAddress',
        'DomainsRegistry contract address (use-case proxy)'
    )
    .addParam('domainId', 'Case-sensitive domain identifier')
    .addParam('did', 'Controller DID (0x followed by 64 hex digits)')
    .setAction(async ({ contractAddress, domainId, did }, hre) => {
        try {
            console.log('DomainsRegistry · isController (read-only)')
            console.log('Network: ' + hre.network.name)
            console.log('Contract address: ' + contractAddress)
            const result = await isController(
                contractAddress,
                domainId,
                did,
                hre.ethers.provider
            )
            console.log('Domain: ' + domainId)
            console.log('DID: ' + did)
            console.log('Is controller: ' + result.isController)
            return result
        } catch (error: unknown) {
            const reason =
                error instanceof RegistryOperationError
                    ? error.reason
                    : error instanceof Error
                      ? error.message
                      : String(error)
            const code =
                error && typeof error === 'object' && 'code' in error
                    ? ` [${String(error.code)}]`
                    : ''
            // Keep the summary on one terminal line, including multiline RPC errors.
            console.error(
                `\x1b[31mERROR:${code} ${reason.replace(/[\r\n]+/g, ' ')}\x1b[0m`
            )
            throw error
        }
    })

task('domainregistry:isControllerAt', 'isControllerAt (read-only)')
    .addParam(
        'contractAddress',
        'DomainsRegistry contract address (use-case proxy)'
    )
    .addParam('domainId', 'Case-sensitive domain identifier')
    .addParam('did', 'Controller DID (0x followed by 64 hex digits)')
    .addParam(
        'timestamp',
        'Unix timestamp at or before the current block time (uint256 decimal string)'
    )
    .setAction(async ({ contractAddress, domainId, did, timestamp }, hre) => {
        try {
            console.log('DomainsRegistry · isControllerAt (read-only)')
            console.log('Network: ' + hre.network.name)
            console.log('Contract address: ' + contractAddress)
            const result = await isControllerAt(
                contractAddress,
                domainId,
                did,
                timestamp,
                hre.ethers.provider
            )
            console.log('Domain: ' + domainId)
            console.log('Timestamp: ' + result.timestamp)
            console.log('DID: ' + did)
            console.log('Is controller: ' + result.isController)
            return result
        } catch (error: unknown) {
            const reason =
                error instanceof RegistryOperationError
                    ? error.reason
                    : error instanceof Error
                      ? error.message
                      : String(error)
            const code =
                error && typeof error === 'object' && 'code' in error
                    ? ` [${String(error.code)}]`
                    : ''
            // Keep the summary on one terminal line, including multiline RPC errors.
            console.error(
                `\x1b[31mERROR:${code} ${reason.replace(/[\r\n]+/g, ' ')}\x1b[0m`
            )
            throw error
        }
    })
