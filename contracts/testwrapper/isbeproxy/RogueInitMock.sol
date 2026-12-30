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
 * @title RogueInitMock
 * @author ISBE
 * @notice Init contract that is not a facet of any configuration: run with
 * delegatecall, it writes to an arbitrary storage slot of the caller.
 * @dev Test only.
 */
contract RogueInitMock {
    function writeSlot(bytes32 _slot, bytes32 _value) external {
        // solhint-disable-next-line no-inline-assembly
        assembly {
            sstore(_slot, _value)
        }
    }
}
