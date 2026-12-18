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

import {
    TrustedIssuersRegistryInternal
} from './TrustedIssuersRegistryInternal.sol';
import {ITrustedIssuersRegistry} from './ITrustedIssuersRegistry.sol';
import {IssuerType, Attribute, TaoHierarchy} from './Types.sol';
import {
    _TRUSTED_ISSUERS_REGISTRY_RESOLVER_KEY
} from '../../constants/resolverKeys.sol';

abstract contract TrustedIssuersRegistry is
    TrustedIssuersRegistryInternal,
    ITrustedIssuersRegistry
{
    constructor() {
        _disableInitializers(_TRUSTED_ISSUERS_REGISTRY_RESOLVER_KEY);
    }

    /**
     * @notice Sets metadata for an issuer's attribute (Phase 1 of accreditation)
     * @dev Access control is handled by _checkEligibility in the internal function.
     *      The caller must be:
     *      - ISBE admin with _TRUSTED_ISSUERS_REGISTRY_ROLE, OR
     *      - A TAO/RTAO that controls _taoDid
     *      NOTE: _did is the RECIPIENT of the accreditation (the issuer being created/updated),
     *            not the caller. The caller's authorization is validated via _taoDid in _checkEligibility.
     * @param _did Issuer DID (recipient of the accreditation)
     * @param _issuerType Type of issuer (ROOT_TAO, TAO, TI)
     * @param _revisionId Attribute revision identifier
     * @param _taoDid TAO DID that is creating/authorizing this accreditation (caller's TAO)
     * @param _attributeIdTao Attribute ID for TAO validation
     * @param _domain Domain of the attribute (see ITrustedIssuersRegistry.setAttributeMetadata)
     */
    function setAttributeMetadata(
        bytes32 _did,
        IssuerType _issuerType,
        bytes32 _revisionId,
        bytes32 _taoDid,
        bytes32 _attributeIdTao,
        bytes32 _domain
    )
        external
        override
        whenNotPaused
        onlyValidIssuerType(_issuerType)
        bytes32IsNotZero(_revisionId)
        onlyBySameIssuer(_did, _revisionId)
    {
        (
            bytes32 attributeId,
            bytes32 newRevisionId,
            TaoHierarchy memory taoHierarchy
        ) = _setAttributeMetadata(
                _did,
                _issuerType,
                _revisionId,
                _taoDid,
                _attributeIdTao,
                _domain
            );
        emit AttributeMetadataSet(
            _did,
            _issuerType,
            _revisionId,
            taoHierarchy.taoDid,
            _attributeIdTao,
            attributeId,
            newRevisionId,
            taoHierarchy.rootTaoDid,
            taoHierarchy.domain
        );
    }

    function setAttributeData(
        bytes32 _did,
        bytes32 _attributeId,
        bytes calldata _attributeData
    )
        external
        override
        whenNotPaused
        onlyControllerOrAuth(_did)
        bytes32IsNotZero(_attributeId)
        onlyValidAttributeId(_did, _attributeId)
        emptyBytes(_attributeData)
    {
        _setAttributeData(_did, _attributeId, _attributeData);
        emit AttributeDataSet(_did, _attributeId, _attributeData);
    }

    function getIssuer(
        bytes32 _did
    )
        external
        view
        override
        returns (bool noAttributesAccepted_, uint256 totalAttributes_)
    {
        return _getIssuer(_did);
    }

    function getIssuers(
        uint256 _page,
        uint256 _pageSize
    )
        external
        view
        override
        returns (
            bytes32[] memory items_,
            uint256 total_,
            uint256 howMany_,
            uint256 prev_,
            uint256 next_
        )
    {
        return _getIssuers(_page, _pageSize);
    }

    function getIssuerAttributes(
        bytes32 _did,
        uint256 _page,
        uint256 _pageSize
    )
        external
        view
        override
        returns (
            bytes32[] memory items_,
            uint256 total_,
            uint256 howMany_,
            uint256 prev_,
            uint256 next_
        )
    {
        return _getIssuerAttributes(_did, _page, _pageSize);
    }

    function getIssuerAttributeRevisions(
        bytes32 _did,
        bytes32 _anyAttrVersHash,
        uint256 _page,
        uint256 _pageSize
    )
        external
        view
        override
        returns (
            bytes32[] memory items_,
            uint256 total_,
            uint256 howMany_,
            uint256 prev_,
            uint256 next_
        )
    {
        return
            _getIssuerAttributeRevisions(
                _did,
                _anyAttrVersHash,
                _page,
                _pageSize
            );
    }

    function getLatestRevisionAttributeId(
        bytes32 _did,
        bytes32 _attributeId
    ) external view override returns (bytes32 latestRevisionAttributeId_) {
        return _getLatestRevisionAttributeId(_did, _attributeId);
    }

    function getRevisionAttribute(
        bytes32 _did,
        bytes32 _attributeId,
        bytes32 _revisionId
    ) external view override returns (Attribute memory attribute_) {
        return _getRevisionAttribute(_did, _attributeId, _revisionId);
    }

    function getLatestRevisionAttribute(
        bytes32 _issuerDid,
        bytes32 _attributeId
    ) external view override returns (Attribute memory attribute_) {
        return _getLatestRevisionAttribute(_issuerDid, _attributeId);
    }
}
