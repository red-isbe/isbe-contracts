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
 * @title Issuer Management Data Structures
 * @notice Core data structures for managing issuer attributes and metadata
 * @dev Implements hierarchical validation with decentralised identifier tracking
 * @author ISBE Development Team
 */

/**
 * @notice Enumeration of issuer types with hierarchical validation rules
 * @param NONE Uninitialised issuer state
 * @param ROOT_TAO Top-level authority issuer
 * @param TAO Trusted Authority issuer
 * @param TI Issuer entity
 * @param REVOKED Permanently invalidated issuer
 */
enum IssuerType {
    NONE,
    ROOT_TAO,
    TAO,
    TI,
    REVOKED
}

/**
 * @notice Metadata structure for attribute version tracking
 * @param did Owner's decentralised identifier
 * @param attributeId Unique attribute identifier (first version hash)
 * @param issuerType Issuer type of owner
 * @param taoDid Validating TAO's decentralised identifier
 * @param rootTaoDid Root TAO reference
 * @param domain Domain of the accreditation (keccak256 of its name). Set by the admin on the
 *        ROOT_TAO and inherited by every TAO and TI under it. Zero only in entries written
 *        before the domain was stored. Kept as the last member so existing entries keep their
 *        storage layout.
 */
struct AttributeMetadata {
    bytes32 did;
    bytes32 attributeId;
    IssuerType issuerType;
    bytes32 taoDid;
    bytes32 rootTaoDid;
    bytes32 domain;
}

/**
 * @notice Structure representing issuer attribute data
 * @param did Issuer's decentralised identifier
 * @param attributeId Identifier of the attribute (its first revision), whatever revision is
 *        returned
 * @param attribData Attribute value data
 * @param tao Validating TAO DID
 * @param rootTao Root TAO reference
 * @param issuerType Type of issuer entity
 * @param domain Domain of the accreditation (zero in entries written before it was stored)
 * @param revisionId Identifier of the revision returned (ISBECORE-601)
 */
struct Attribute {
    bytes32 did;
    bytes32 attributeId;
    bytes attribData;
    bytes32 tao;
    bytes32 rootTao;
    IssuerType issuerType;
    bytes32 domain;
    bytes32 revisionId;
}

/**
 * @notice Entity data structure for attribute management
 * @param attributes List of attribute first version hashes
 * @param revisions Mapping of attribute versions to data values
 * @param revisionHashes Mapping of first version hashes to version history
 * @param noAttributesAccepted Flag indicating if entity has accepted attributes
 */
struct Entity {
    bytes32[] attributes;
    mapping(bytes32 attributeId => bytes values) revisions;
    mapping(bytes32 firstAttrId => bytes32[] versions) revisionHashes;
    bool noAttributesAccepted;
}

/**
 * @notice Intermediate structure for TAO hierarchy resolution
 * @param taoDid The TAO DID that validates this attribute
 * @param rootTaoDid The root TAO in the trust chain
 * @param lastRevisionIdTao Latest revision of TAO's attribute
 * @param domain Domain of the authorising accreditation (the given one for a ROOT_TAO, the
 *        TAO's otherwise; zero if it has none) and, after _checkDomain, the one to store
 */
struct TaoHierarchy {
    bytes32 taoDid;
    bytes32 rootTaoDid;
    bytes32 lastRevisionIdTao;
    bytes32 domain;
}

function _buildAttribute(
    bytes32 _did,
    bytes32 _attributeId,
    bytes memory _attribData,
    bytes32 _tao,
    bytes32 _rootTao,
    IssuerType _issuerType,
    bytes32 _domain,
    bytes32 _revisionId
) pure returns (Attribute memory attribute_) {
    attribute_ = Attribute({
        did: _did,
        attributeId: _attributeId,
        attribData: _attribData,
        tao: _tao,
        rootTao: _rootTao,
        issuerType: _issuerType,
        domain: _domain,
        revisionId: _revisionId
    });
}

function _buildAttributeMetadata(
    bytes32 _did,
    bytes32 _attributeId,
    IssuerType _issuerType,
    bytes32 _taoDid,
    bytes32 _rootTaoDid,
    bytes32 _domain
) pure returns (AttributeMetadata memory attributeMetadata_) {
    attributeMetadata_ = AttributeMetadata({
        did: _did,
        attributeId: _attributeId,
        issuerType: _issuerType,
        taoDid: _taoDid,
        rootTaoDid: _rootTaoDid,
        domain: _domain
    });
}
