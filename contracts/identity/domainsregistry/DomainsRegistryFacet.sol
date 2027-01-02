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

import {_DOMAINS_REGISTRY_RESOLVER_KEY} from '../../constants/resolverKeys.sol';
import {DomainsRegistry} from './DomainsRegistry.sol';
import {
    IEIP2535Introspection
} from '../../proxies/eip2535/interfaces/IEIP2535Introspection.sol';

/// @title DomainsRegistryFacet
/// @notice Exposes registry metadata for the use-case proxy
/// @dev Advertises the public domain and controller operations
contract DomainsRegistryFacet is DomainsRegistry, IEIP2535Introspection {
    function interfacesIntrospection()
        external
        pure
        returns (bytes4[] memory interfaces_)
    {
        return _implementedInterfaces();
    }

    function businessIdIntrospection()
        external
        pure
        override
        returns (bytes32 businessId_)
    {
        businessId_ = _DOMAINS_REGISTRY_RESOLVER_KEY;
    }

    function selectorsIntrospection()
        external
        pure
        override
        returns (bytes4[] memory selectors_)
    {
        uint256 selectorsLength = 7;
        selectors_ = new bytes4[](selectorsLength);
        selectors_[--selectorsLength] = this.addController.selector;
        selectors_[--selectorsLength] = this.removeController.selector;
        selectors_[--selectorsLength] = this.getDomains.selector;
        selectors_[--selectorsLength] = this.getControllers.selector;
        selectors_[--selectorsLength] = this.getControllersAt.selector;
        selectors_[--selectorsLength] = this.isController.selector;
        selectors_[--selectorsLength] = this.isControllerAt.selector;
    }
}
