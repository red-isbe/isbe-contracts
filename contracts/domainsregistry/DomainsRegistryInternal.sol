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

import {Common} from '../core/Common.sol';
import {IDomainsRegistry} from './IDomainsRegistry.sol';
import {
    _DOMAINS_REGISTRY_STORAGE_POSITION
} from '../constants/storagePositions.sol';

/// @title Domain storage and controller period lookup
abstract contract DomainsRegistryInternal is Common {
    struct Period {
        uint256 start;
        uint256 end;
    }
    struct Controller {
        string did;
        Period[] periods;
    }
    struct Domain {
        string domainId;
        bool exists;
        bytes32[] controllerKeys;
        mapping(bytes32 controllerKey => Controller) controllers;
    }
    struct RegistryStorage {
        bytes32[] domainKeys;
        mapping(bytes32 domainKey => Domain) domains;
    }

    uint256 private constant _MAX_PAGE_SIZE = 100;

    function _addController(
        string calldata domainId,
        string calldata did
    ) internal {
        RegistryStorage storage registry = _registryStorage();
        bytes32 domainKey = keccak256(bytes(domainId));
        Domain storage domain = registry.domains[domainKey];
        if (!domain.exists) {
            domain.exists = true;
            domain.domainId = domainId;
            registry.domainKeys.push(domainKey);
        }
        bytes32 key = keccak256(bytes(did));
        Controller storage controller = domain.controllers[key];
        require(
            !_active(controller),
            IDomainsRegistry.ControllerAlreadyActive(domainId, did)
        );
        if (controller.periods.length == 0) {
            controller.did = did;
            domain.controllerKeys.push(key);
        }
        controller.periods.push(Period(block.timestamp, 0));
        emit IDomainsRegistry.ControllerAdded(
            domainId,
            did,
            block.timestamp,
            _msgSender()
        );
    }

    function _removeController(
        string calldata domainId,
        string calldata did
    ) internal {
        Controller storage controller = _domain(domainId).controllers[
            keccak256(bytes(did))
        ];
        require(
            _active(controller),
            IDomainsRegistry.ControllerNotActive(domainId, did)
        );
        controller.periods[controller.periods.length - 1].end = block.timestamp;
        emit IDomainsRegistry.ControllerRemoved(
            domainId,
            did,
            block.timestamp,
            _msgSender()
        );
    }

    function _getDomains(
        uint256 page,
        uint256 pageSize
    ) internal view returns (string[] memory ids) {
        require(
            pageSize != 0 && pageSize <= _MAX_PAGE_SIZE,
            IDomainsRegistry.InvalidPageSize(pageSize)
        );
        RegistryStorage storage registry = _registryStorage();
        uint256 total = registry.domainKeys.length;
        if (total == 0 || page > (total - 1) / pageSize) return new string[](0);
        uint256 start = page * pageSize;
        uint256 remaining = total - start;
        ids = new string[](remaining < pageSize ? remaining : pageSize);
        for (uint256 i; i < ids.length; ++i) {
            ids[i] = registry.domains[registry.domainKeys[start + i]].domainId;
        }
    }

    function _controllers(
        string calldata domainId,
        uint256 timestamp,
        bool historical
    ) internal view returns (string[] memory dids) {
        Domain storage domain = _domain(domainId);
        bytes32[] memory matches = new bytes32[](domain.controllerKeys.length);
        uint256 count;
        for (uint256 i; i < matches.length; ++i) {
            bytes32 key = domain.controllerKeys[i];
            Controller storage controller = domain.controllers[key];
            if (
                historical
                    ? _activeAt(controller, timestamp)
                    : _active(controller)
            ) {
                matches[count++] = key;
            }
        }
        dids = new string[](count);
        for (uint256 i; i < count; ++i)
            dids[i] = domain.controllers[matches[i]].did;
    }

    function _active(
        Controller storage controller
    ) internal view returns (bool) {
        uint256 length = controller.periods.length;
        return length != 0 && controller.periods[length - 1].end == 0;
    }

    function _activeAt(
        Controller storage controller,
        uint256 timestamp
    ) internal view returns (bool) {
        // Find the first strictly later start, skipping every equal start.
        uint256 low;
        uint256 high = controller.periods.length;
        while (low < high) {
            uint256 mid = low + (high - low) / 2;
            if (controller.periods[mid].start <= timestamp) low = mid + 1;
            else high = mid;
        }
        if (low == 0) return false;
        uint256 end = controller.periods[low - 1].end;
        return end == 0 || timestamp < end;
    }

    function _domain(
        string calldata domainId
    ) internal view returns (Domain storage) {
        return _registryStorage().domains[keccak256(bytes(domainId))];
    }

    function _registryStorage()
        private
        pure
        returns (RegistryStorage storage registry)
    {
        bytes32 position = _DOMAINS_REGISTRY_STORAGE_POSITION;
        // solhint-disable-next-line no-inline-assembly
        assembly {
            registry.slot := position
        }
    }
}
