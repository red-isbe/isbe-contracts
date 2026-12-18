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

/// @title Domains registry
interface IDomainsRegistry {
    event ControllerAdded(
        string domainId,
        bytes32 did,
        uint256 timestamp,
        address indexed actor
    );
    event ControllerRemoved(
        string domainId,
        bytes32 did,
        uint256 timestamp,
        address indexed actor
    );
    error ControllerAlreadyActive(string domainId, bytes32 did);
    error ControllerNotActive(string domainId, bytes32 did);
    error InvalidPageSize(uint256 pageSize);
    error FutureTimestamp(uint256 timestamp);

    /// @notice Open a new control period. Requires the registry role and an unpaused proxy.
    /// @param domainId Case-sensitive domain identifier.
    /// @param did Controller DID as a 32-byte identifier.
    function addController(string calldata domainId, bytes32 did) external;

    /// @notice Close the active period. Requires the registry role and an unpaused proxy.
    /// @param domainId Case-sensitive domain identifier.
    /// @param did Controller DID as a 32-byte identifier.
    function removeController(string calldata domainId, bytes32 did) external;

    /// @notice List registered domains in registration order, including inactive domains.
    /// @param page One-based page number.
    /// @param pageSize Number of domains per page, from 1 to 100.
    /// @return items Domain identifiers in registration order.
    /// @return total Number of registered domains.
    /// @return howMany Number of identifiers on this page.
    /// @return prev Previous page number.
    /// @return next Next page number.
    function getDomains(
        uint256 page,
        uint256 pageSize
    )
        external
        view
        returns (
            string[] memory items,
            uint256 total,
            uint256 howMany,
            uint256 prev,
            uint256 next
        );

    /// @notice List active DIDs in first-association order. Scans every DID ever associated with this domain.
    /// @param domainId Case-sensitive domain identifier.
    /// @param page One-based page number.
    /// @param pageSize Number of controllers per page, from 1 to 100.
    /// @return items Active DIDs in first-association order.
    /// @return total Number of active controllers for this domain.
    /// @return howMany Number of DIDs on this page.
    /// @return prev Previous page number.
    /// @return next Next page number.
    function getControllers(
        string calldata domainId,
        uint256 page,
        uint256 pageSize
    )
        external
        view
        returns (
            bytes32[] memory items,
            uint256 total,
            uint256 howMany,
            uint256 prev,
            uint256 next
        );

    /// @notice List DIDs active at the timestamp in first-association order.
    /// @dev DO NOT USE THIS FUNCTION INSIDE A TRANSACTION.
    /// @dev Searches the history of every DID ever associated with this domain.
    /// @param domainId Case-sensitive domain identifier.
    /// @param timestamp Unix timestamp at or before the current block time.
    /// @return Matching identifiers in registry order.
    function getControllersAt(
        string calldata domainId,
        uint256 timestamp
    ) external view returns (bytes32[] memory);

    /// @notice Check whether the specified association has an open period.
    /// @param domainId Case-sensitive domain identifier.
    /// @param did Controller DID as a 32-byte identifier.
    /// @return Whether the controller matches.
    function isController(
        string calldata domainId,
        bytes32 did
    ) external view returns (bool);

    /// @notice Check membership after all changes at the timestamp using inclusive starts and exclusive ends.
    /// @dev DO NOT USE THIS FUNCTION INSIDE A TRANSACTION.
    /// @param domainId Case-sensitive domain identifier.
    /// @param did Controller DID as a 32-byte identifier.
    /// @param timestamp Unix timestamp at or before the current block time.
    /// @return Whether the controller matches.
    function isControllerAt(
        string calldata domainId,
        bytes32 did,
        uint256 timestamp
    ) external view returns (bool);
}
