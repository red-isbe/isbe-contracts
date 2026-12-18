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

import {LibCommon} from '../../core/LibCommon.sol';
import {Common} from '../../core/Common.sol';
import {IDomainsRegistry} from './IDomainsRegistry.sol';
import {
    _DOMAINS_REGISTRY_STORAGE_POSITION
} from '../../constants/storagePositions.sol';

/// @title Domain storage and controller period lookup
abstract contract DomainsRegistryInternal is Common {
    struct Period {
        uint256 start;
        uint256 end;
    }
    struct Controller {
        Period[] periods;
    }
    struct Domain {
        string domainId;
        bytes32[] controllerKeys;
        mapping(bytes32 controllerKey => Controller) controllers;
    }
    struct RegistryStorage {
        bytes32[] domainKeys;
        mapping(bytes32 domainKey => Domain) domains;
    }

    uint256 private constant _MAX_PAGE_SIZE = 100;

    function _addController(string calldata domainId, bytes32 did) internal {
        RegistryStorage storage registry = _registryStorage();
        bytes32 domainKey = keccak256(bytes(domainId));
        Domain storage domain = registry.domains[domainKey];
        if (bytes(domain.domainId).length == 0) {
            domain.domainId = domainId;
            registry.domainKeys.push(domainKey);
        }
        Controller storage controller = domain.controllers[did];
        require(
            !_active(controller),
            IDomainsRegistry.ControllerAlreadyActive(domainId, did)
        );
        if (controller.periods.length == 0) {
            domain.controllerKeys.push(did);
        }
        controller.periods.push(Period(block.timestamp, 0));
        emit IDomainsRegistry.ControllerAdded(
            domainId,
            did,
            block.timestamp,
            _msgSender()
        );
    }

    function _removeController(string calldata domainId, bytes32 did) internal {
        Controller storage controller = _domain(domainId).controllers[did];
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
    )
        internal
        view
        returns (
            string[] memory items_,
            uint256 total_,
            uint256 howMany_,
            uint256 prev_,
            uint256 next_
        )
    {
        RegistryStorage storage registry = _registryStorage();
        total_ = registry.domainKeys.length;
        uint256 cursor;
        (cursor, howMany_, prev_, next_) = _pagination(total_, page, pageSize);
        items_ = new string[](howMany_);
        for (uint256 i; i < howMany_; ) {
            items_[i] = registry.domains[registry.domainKeys[cursor]].domainId;
            unchecked {
                ++i;
                ++cursor;
            }
        }
    }

    function _getControllers(
        string calldata domainId,
        uint256 page,
        uint256 pageSize
    )
        internal
        view
        returns (
            bytes32[] memory items_,
            uint256 total_,
            uint256 howMany_,
            uint256 prev_,
            uint256 next_
        )
    {
        bytes32[] memory active = _controllers(
            domainId,
            block.timestamp,
            false
        );
        total_ = active.length;
        uint256 cursor;
        (cursor, howMany_, prev_, next_) = _pagination(total_, page, pageSize);
        items_ = new bytes32[](howMany_);
        for (uint256 i; i < howMany_; ++i) {
            items_[i] = active[cursor + i];
        }
    }

    function _pagination(
        uint256 total_,
        uint256 page,
        uint256 pageSize
    )
        private
        pure
        returns (uint256 cursor, uint256 howMany_, uint256 prev_, uint256 next_)
    {
        require(
            pageSize != 0 && pageSize <= _MAX_PAGE_SIZE,
            IDomainsRegistry.InvalidPageSize(pageSize)
        );
        (cursor, howMany_, prev_, next_) = LibCommon.getPaginationParameters(
            total_,
            page,
            pageSize
        );
        // LibCommon computes the cursor with unchecked multiplication.
        if (total_ == 0 || page == 0 || page - 1 > (total_ - 1) / pageSize) {
            howMany_ = 0;
        }
    }

    function _controllers(
        string calldata domainId,
        uint256 timestamp,
        bool historical
    ) internal view returns (bytes32[] memory dids) {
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
        dids = new bytes32[](count);
        for (uint256 i; i < count; ++i) dids[i] = matches[i];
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
        // BINARY SEARCH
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
