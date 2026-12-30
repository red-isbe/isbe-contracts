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

/**
 * @title RogueConfigurationManagementMock
 * @author ISBE
 * @notice Configuration management contract outside governance: it accepts
 * every configuration and serves a single facet chosen at deployment.
 * @dev Test only. Shows what a use case proxy would run if it could be
 * pointed at a configuration management contract of the caller's choice.
 */
contract RogueConfigurationManagementMock {
    address private immutable _FACET;

    constructor(address _facet) {
        _FACET = _facet;
    }

    function facetAddress(
        bytes32,
        uint256,
        bytes4
    ) external view returns (address) {
        return _FACET;
    }

    function facetAddresses(
        bytes32,
        uint256
    ) external view returns (address[] memory facetAddresses_) {
        facetAddresses_ = new address[](1);
        facetAddresses_[0] = _FACET;
    }

    // solhint-disable-next-line no-empty-blocks
    function checkConfiguration(bytes32, uint256) external pure {}
}
