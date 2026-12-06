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
pragma solidity ^0.8.28;

import {DomainsRegistryInternal} from './DomainsRegistryInternal.sol';
import {IDomainsRegistry} from './IDomainsRegistry.sol';
import {_DOMAINS_REGISTRY_ROLE} from '../constants/roles.sol';

/// @title Domains registry business operations
abstract contract DomainsRegistry is IDomainsRegistry, DomainsRegistryInternal {
    /// @inheritdoc IDomainsRegistry
    function addController(
        string calldata domainId,
        string calldata did
    )
        external
        override
        whenNotPaused
        onlyRole(_DOMAINS_REGISTRY_ROLE)
        emptyString(domainId)
        emptyString(did)
    {
        _addController(domainId, did);
    }

    /// @inheritdoc IDomainsRegistry
    function removeController(
        string calldata domainId,
        string calldata did
    )
        external
        override
        whenNotPaused
        onlyRole(_DOMAINS_REGISTRY_ROLE)
        emptyString(domainId)
        emptyString(did)
    {
        _removeController(domainId, did);
    }

    /// @inheritdoc IDomainsRegistry
    function getDomains(
        uint256 page,
        uint256 pageSize
    ) external view override returns (string[] memory) {
        return _getDomains(page, pageSize);
    }

    /// @inheritdoc IDomainsRegistry
    function getControllers(
        string calldata domainId
    ) external view override returns (string[] memory) {
        return _controllers(domainId, block.timestamp, false);
    }

    /// @inheritdoc IDomainsRegistry
    function getControllersAt(
        string calldata domainId,
        uint256 timestamp
    ) external view override returns (string[] memory) {
        require(timestamp <= block.timestamp, FutureTimestamp(timestamp));
        return _controllers(domainId, timestamp, true);
    }

    /// @inheritdoc IDomainsRegistry
    function isController(
        string calldata domainId,
        string calldata did
    ) external view override returns (bool) {
        return _active(_domain(domainId).controllers[keccak256(bytes(did))]);
    }

    /// @inheritdoc IDomainsRegistry
    function isControllerAt(
        string calldata domainId,
        string calldata did,
        uint256 timestamp
    ) external view override returns (bool) {
        require(timestamp <= block.timestamp, FutureTimestamp(timestamp));
        return
            _activeAt(
                _domain(domainId).controllers[keccak256(bytes(did))],
                timestamp
            );
    }
    function _implementedInterfaces()
        internal
        pure
        virtual
        override
        returns (bytes4[] memory ids)
    {
        ids = new bytes4[](1);
        ids[0] = type(IDomainsRegistry).interfaceId;
    }
}
