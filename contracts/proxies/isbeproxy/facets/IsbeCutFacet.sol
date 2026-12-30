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

import {_ISBE_CUT_RESOLVER_KEY} from '../../../constants/resolverKeys.sol';
import {IIsbeCut} from '../interfaces/IIsbeCut.sol';
import {IsbeProxyInternal} from '../IsbeProxyInternal.sol';
import {
    IEIP2535Introspection
} from '../../eip2535/interfaces/IEIP2535Introspection.sol';
import {_CONFIGURATION_MANAGER_ROLE} from '../../../constants/roles.sol';
import {
    IConfigurationManagement
} from '../../../factory/configurationmanagement/IConfigurationManagement.sol';

/**
 * @title IsbeCutFacet
 * @notice Diamond facet for managing ISBE proxy configurations
 * @dev Implements IIsbeCut interface within an EIP-2535 Diamond proxy system
 * @author ISBE
 */
contract IsbeCutFacet is IIsbeCut, IsbeProxyInternal, IEIP2535Introspection {
    function setIsbeProxyConfiguration(
        IConfigurationManagement _configurationManagement,
        bytes32 _configurationId,
        uint256 _version,
        address[] calldata _init,
        bytes[] calldata _data
    )
        external
        override
        onlyRole(_CONFIGURATION_MANAGER_ROLE)
        whenNotPaused
        onlyValidConfiguration(
            _configurationManagement,
            _configurationId,
            _version
        )
    {
        _checkConfigurationManagementUnchanged(_configurationManagement);
        _checkInitAddressesInConfiguration(_configurationId, _version, _init);

        _setIsbeProxyConfiguration(
            _configurationManagement,
            _configurationId,
            _version,
            _init,
            _data
        );

        emit IsbeProxyConfigurationSet(
            address(_configurationManagement),
            _configurationId,
            _version,
            _init,
            _data
        );
    }

    function interfacesIntrospection()
        external
        pure
        returns (bytes4[] memory interfaces_)
    {
        uint256 interfacesLength = 1;
        interfaces_ = new bytes4[](interfacesLength);
        interfaces_[--interfacesLength] = type(IIsbeCut).interfaceId;
    }

    function businessIdIntrospection()
        external
        pure
        override
        returns (bytes32 businessId_)
    {
        businessId_ = _ISBE_CUT_RESOLVER_KEY;
    }

    function selectorsIntrospection()
        external
        pure
        override
        returns (bytes4[] memory selectors_)
    {
        uint256 selectorsLength = 1;
        selectors_ = new bytes4[](selectorsLength);
        selectors_[--selectorsLength] = this.setIsbeProxyConfiguration.selector;
    }

    /**
     * @dev The proxy keeps the configuration management contract it was
     * deployed with: pointing it elsewhere would let the caller decide which
     * code the proxy runs, outside the configurations registered by governance.
     */
    function _checkConfigurationManagementUnchanged(
        IConfigurationManagement _configurationManagement
    ) private view {
        address current = address(_getIsbeFactory());
        if (address(_configurationManagement) != current) {
            revert ConfigurationManagementCannotChange(
                current,
                address(_configurationManagement)
            );
        }
    }

    /**
     * @dev Init addresses run with delegatecall in the proxy. Only facets of
     * the target configuration, as the configuration management contract
     * resolves it, may run; address(0) entries are skipped by the switch.
     */
    function _checkInitAddressesInConfiguration(
        bytes32 _configurationId,
        uint256 _version,
        address[] calldata _init
    ) private view {
        uint256 initLength = _init.length;
        if (initLength == 0) {
            return;
        }
        address[] memory facets = _getIsbeFactory().facetAddresses(
            _configurationId,
            _version
        );
        for (uint256 i; i < initLength; ) {
            address init = _init[i];
            if (init != address(0) && !_contains(facets, init)) {
                revert InitAddressNotInConfiguration(init);
            }
            unchecked {
                ++i;
            }
        }
    }

    function _contains(
        address[] memory _list,
        address _item
    ) private pure returns (bool) {
        uint256 length = _list.length;
        for (uint256 i; i < length; ) {
            if (_list[i] == _item) {
                return true;
            }
            unchecked {
                ++i;
            }
        }
        return false;
    }
}
