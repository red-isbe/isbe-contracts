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

import {Common} from '../../core/Common.sol';
import {IAccessControlEoa} from './IAccessControlEoa.sol';
import {_ACCESS_CONTROL_RESOLVER_KEY} from '../../constants/resolverKeys.sol';
import {_ACCESS_CONTROL_FACET_VERSION} from '../../constants/facetVersions.sol';
import {_DEFAULT_ADMIN_ROLE} from '../../constants/roles.sol';

/// @title AccessControl
/// @author ISBE team
/// @notice Implements EOA-based role access control mechanisms
/// @dev Inherits from IAccessControlEoa and Common, providing address-based role management functions
abstract contract AccessControl is IAccessControlEoa, Common {
    /// @notice Constructor that disables the initializer
    constructor() {
        _disableInitializers(_ACCESS_CONTROL_RESOLVER_KEY);
    }

    /// @notice Initializes the access control contract
    /// @param _rbacs Array of role-based access control configurations to initialize with
    function initializeAccessControl(
        IAccessControlEoa.Rbac[] memory _rbacs
    )
        external
        initializer(_ACCESS_CONTROL_RESOLVER_KEY, _ACCESS_CONTROL_FACET_VERSION)
    {
        _initializeRbacs(_rbacs);
    }

    function grantRole(
        bytes32 _role,
        address _account
    )
        external
        override
        protectISBERole(_role)
        onlyRole(_getRoleAdmin(_role))
        whenNotPaused
    {
        _grantRole(_role, _account);
    }

    function revokeRole(
        bytes32 _role,
        address _account
    )
        external
        override
        protectISBERole(_role)
        onlyRole(_getRoleAdmin(_role))
        whenNotPaused
    {
        // As in renounceRole, the last member of ISBE_ROLE or DEFAULT_ADMIN_ROLE cannot
        // be revoked, so the contract is never left without them. This matters in the
        // governance, where ISBE_ROLE can be revoked.
        if (
            (_isISBERole(_role) || _role == _DEFAULT_ADMIN_ROLE) &&
            _hasEoaRole(_role, _account) &&
            _getRoleMembersCount(_role) < 2
        ) {
            revert AtLeastOneMemberForRole(_role);
        }
        _revokeRole(_role, _account);
    }

    function setRoleAdmin(
        bytes32 _role,
        bytes32 _adminRole
    )
        external
        override
        protectISBERole(_role)
        onlyRole(_getRoleAdmin(_role))
        whenNotPaused
    {
        _setRoleAdmin(_role, _adminRole);
    }

    function renounceRole(bytes32 _role) external override whenNotPaused {
        // ISBE_ROLE and DEFAULT_ADMIN_ROLE cannot be left without members. For
        // DEFAULT_ADMIN_ROLE it only applies to a member, so renouncing a role the
        // caller does not have still does nothing.
        bool lastMemberProtected = _isISBERole(_role) ||
            (_role == _DEFAULT_ADMIN_ROLE && _hasEoaRole(_role, _msgSender()));
        if (lastMemberProtected && _getRoleMembersCount(_role) < 2) {
            revert AtLeastOneMemberForRole(_role);
        }
        _revokeRole(_role, _msgSender());
    }

    function hasRole(
        bytes32 _role,
        address _account
    ) external view override returns (bool) {
        return _hasRole(_role, _account);
    }

    function getRoleAdmin(
        bytes32 _role
    ) external view override returns (bytes32) {
        return _getRoleAdmin(_role);
    }

    function getRoleMembersCount(
        bytes32 _role
    ) external view override returns (uint256) {
        return _getRoleMembersCount(_role);
    }

    function getRoleMembers(
        bytes32 _role,
        uint256 _pageIndex,
        uint256 _pageLength
    ) external view override returns (address[] memory members_) {
        return _getRoleMembers(_role, _pageIndex, _pageLength);
    }

    function getRolesByAccountCount(
        address _account
    ) external view override returns (uint256) {
        return _getRolesByAccountCount(_account);
    }

    function getRolesByAccount(
        address _account,
        uint256 _pageIndex,
        uint256 _pageLength
    ) external view override returns (bytes32[] memory roles_) {
        return _getRolesByAccount(_account, _pageIndex, _pageLength);
    }

    /// @notice Returns the interfaces implemented by this contract
    /// @return interfaces_ Array of interface IDs
    function _implementedInterfaces()
        internal
        pure
        virtual
        override
        returns (bytes4[] memory interfaces_)
    {
        uint256 interfacesLength = 1;
        interfaces_ = new bytes4[](interfacesLength);
        interfaces_[--interfacesLength] = type(IAccessControlEoa).interfaceId;
    }
}
