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
        string did,
        uint256 timestamp,
        address indexed actor
    );
    event ControllerRemoved(
        string domainId,
        string did,
        uint256 timestamp,
        address indexed actor
    );
    error ControllerAlreadyActive(string domainId, string did);
    error ControllerNotActive(string domainId, string did);
    error InvalidPageSize(uint256 pageSize);
    error FutureTimestamp(uint256 timestamp);

    /// @notice Open a new control period. Requires the registry role and an unpaused proxy.
    /// @param domainId Case-sensitive domain identifier.
    /// @param did Case-sensitive controller DID.
    function addController(
        string calldata domainId,
        string calldata did
    ) external;

    /// @notice Close the active period. Requires the registry role and an unpaused proxy.
    /// @param domainId Case-sensitive domain identifier.
    /// @param did Case-sensitive controller DID.
    function removeController(
        string calldata domainId,
        string calldata did
    ) external;

    /// @notice List registered domains in registration order, including inactive domains.
    /// @param page Zero-based page index.
    /// @param pageSize Number of domains per page, from 1 to 100.
    /// @return Matching identifiers in registry order.
    function getDomains(
        uint256 page,
        uint256 pageSize
    ) external view returns (string[] memory);

    /// @notice List active DIDs in first-association order. Scans every DID ever associated with this domain.
    /// @param domainId Case-sensitive domain identifier.
    /// @return Matching identifiers in registry order.
    function getControllers(
        string calldata domainId
    ) external view returns (string[] memory);

    /// @notice List DIDs active at the timestamp in first-association order.
    /// @dev DO NOT USE THIS FUNCTION INSIDE A TRANSACTION.
    /// @dev Searches the history of every DID ever associated with this domain.
    /// @param domainId Case-sensitive domain identifier.
    /// @param timestamp Unix timestamp at or before the current block time.
    /// @return Matching identifiers in registry order.
    function getControllersAt(
        string calldata domainId,
        uint256 timestamp
    ) external view returns (string[] memory);

    /// @notice Check whether the specified association has an open period.
    /// @param domainId Case-sensitive domain identifier.
    /// @param did Case-sensitive controller DID.
    /// @return Whether the controller matches.
    function isController(
        string calldata domainId,
        string calldata did
    ) external view returns (bool);

    /// @notice Check membership after all changes at the timestamp using inclusive starts and exclusive ends.
    /// @dev DO NOT USE THIS FUNCTION INSIDE A TRANSACTION.
    /// @param domainId Case-sensitive domain identifier.
    /// @param did Case-sensitive controller DID.
    /// @param timestamp Unix timestamp at or before the current block time.
    /// @return Whether the controller matches.
    function isControllerAt(
        string calldata domainId,
        string calldata did,
        uint256 timestamp
    ) external view returns (bool);
}
