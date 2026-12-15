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

import {_PROOF_STORAGE_POSITION} from '../constants/storagePositions.sol';
import {_HASH_TIMESTAMP_ROLE} from '../constants/roles.sol';
import {IProof} from './IProof.sol';
import {IAccessControlEoa} from '../access/accessControl/IAccessControlEoa.sol';
import {
    IServiceDidRegistry
} from '../identity/servicedidregistry/interfaces/IServiceDidRegistry.sol';
import {
    ServiceDidRegistryInternal
} from '../identity/servicedidregistry/ServiceDidRegistryInternal.sol';

abstract contract ProofInternal is ServiceDidRegistryInternal {
    /**
     * @dev DID records and account records are kept in separate mappings, so the two
     *      identity kinds share no key space and cannot collide. The account fields are
     *      appended after the original ones, keeping the existing layout.
     */
    struct ProofStorage {
        mapping(bytes32 hash => mapping(bytes32 did => IProof.EvidenceRecord)) records;
        mapping(bytes32 hash => bytes32[] dids) didsByHash;
        mapping(bytes32 hash => mapping(address account => IProof.EvidenceRecord)) accountRecords;
        mapping(bytes32 hash => address[] accounts) accountsByHash;
    }

    /**
     * @dev Authorization runs before the duplicate check, so only an authorized signer of
     *      the entity learns through a transaction that the pair already exists.
     */
    function _registerEvidence(
        bytes32 _serviceDid,
        bytes32 _hash,
        bytes32 _parentHash
    )
        internal
        returns (
            bytes32 did_,
            IProof.EvidenceRecord memory record_,
            bool alreadyRegistered_
        )
    {
        address signer = _msgSender();
        did_ = _entityDidOf(_serviceDid, signer);

        ProofStorage storage $ = _proofStorage();
        IProof.EvidenceRecord storage slot = $.records[_hash][did_];
        if (_isRegistered(slot)) return (did_, slot, true);
        require(
            !_isNotEmptyBytes32(_parentHash) ||
                _isRegistered($.records[_parentHash][did_]),
            IProof.ParentNotRegistered(_parentHash, did_)
        );

        record_ = _storeRecord(slot, signer, _parentHash);
        $.didsByHash[_hash].push(did_);

        emit IProof.EvidenceRegistered(
            _hash,
            did_,
            signer,
            _serviceDid,
            _parentHash,
            record_.blockNumber,
            record_.timestamp
        );
    }

    /**
     * @dev The role must be granted to the sender address itself in this proxy
     *      (_hasEoaRole): the record is attributed to that account, so a role inherited
     *      from a DID the address resolves to does not authorise it. Entities use the
     *      service DID flow instead.
     */
    function _registerEvidenceWithRole(
        bytes32 _hash,
        bytes32 _parentHash
    )
        internal
        returns (IProof.EvidenceRecord memory record_, bool alreadyRegistered_)
    {
        address account = _msgSender();
        require(
            _hasEoaRole(_HASH_TIMESTAMP_ROLE, account),
            IAccessControlEoa.AccountHasNoRole(account, _HASH_TIMESTAMP_ROLE)
        );

        ProofStorage storage $ = _proofStorage();
        IProof.EvidenceRecord storage slot = $.accountRecords[_hash][account];
        if (_isRegistered(slot)) return (slot, true);
        require(
            !_isNotEmptyBytes32(_parentHash) ||
                _isRegistered($.accountRecords[_parentHash][account]),
            IProof.ParentNotRegisteredByAccount(_parentHash, account)
        );

        record_ = _storeRecord(slot, account, _parentHash);
        $.accountsByHash[_hash].push(account);

        emit IProof.EvidenceRegisteredByAccount(
            _hash,
            account,
            _parentHash,
            record_.blockNumber,
            record_.timestamp
        );
    }

    function _existsEvidence(
        bytes32 _hash,
        bytes32 _did
    ) internal view returns (bool) {
        return _isRegistered(_proofStorage().records[_hash][_did]);
    }

    function _existsEvidenceByAccount(
        bytes32 _hash,
        address _account
    ) internal view returns (bool) {
        return _isRegistered(_proofStorage().accountRecords[_hash][_account]);
    }

    function _getEvidenceRecord(
        bytes32 _hash,
        bytes32 _did
    ) internal view returns (IProof.EvidenceRecord memory) {
        return _proofStorage().records[_hash][_did];
    }

    function _getEvidenceRecordByAccount(
        bytes32 _hash,
        address _account
    ) internal view returns (IProof.EvidenceRecord memory) {
        return _proofStorage().accountRecords[_hash][_account];
    }

    function _getEvidenceRecordsCount(
        bytes32 _hash
    ) internal view returns (uint256) {
        return _proofStorage().didsByHash[_hash].length;
    }

    function _getAccountEvidenceRecordsCount(
        bytes32 _hash
    ) internal view returns (uint256) {
        return _proofStorage().accountsByHash[_hash].length;
    }

    function _getEvidenceRecords(
        bytes32 _hash,
        uint256 _pageIndex,
        uint256 _pageLength
    )
        internal
        view
        returns (
            bytes32[] memory dids_,
            IProof.EvidenceRecord[] memory records_
        )
    {
        ProofStorage storage $ = _proofStorage();
        bytes32[] storage all = $.didsByHash[_hash];
        (uint256 start, uint256 size) = _page(
            all.length,
            _pageIndex,
            _pageLength
        );

        dids_ = new bytes32[](size);
        records_ = new IProof.EvidenceRecord[](size);
        for (uint256 index; index < size; ) {
            bytes32 did = all[start + index];
            dids_[index] = did;
            records_[index] = $.records[_hash][did];
            unchecked {
                ++index;
            }
        }
    }

    function _getAccountEvidenceRecords(
        bytes32 _hash,
        uint256 _pageIndex,
        uint256 _pageLength
    )
        internal
        view
        returns (
            address[] memory accounts_,
            IProof.EvidenceRecord[] memory records_
        )
    {
        ProofStorage storage $ = _proofStorage();
        address[] storage all = $.accountsByHash[_hash];
        (uint256 start, uint256 size) = _page(
            all.length,
            _pageIndex,
            _pageLength
        );

        accounts_ = new address[](size);
        records_ = new IProof.EvidenceRecord[](size);
        for (uint256 index; index < size; ) {
            address account = all[start + index];
            accounts_[index] = account;
            records_[index] = $.accountRecords[_hash][account];
            unchecked {
                ++index;
            }
        }
    }

    /**
     * @dev Resolved at registration time: the record existing in block N proves the
     *      signer held the current key of an active service DID of the entity in block N,
     *      whatever happens later (rotation, expiry or deactivation).
     *
     *      Comparing the derived address with the sender is enough to bind the key: the
     *      address only matches when the sender holds the private key of those
     *      coordinates on the curve the network operates on.
     *
     *      `isServiceDidActive` does not evaluate the controlling organisation, so it is
     *      checked here as well:
     *      - Use case: through `serviceDidOf(signer)`, which applies the organisation
     *        cascade in the governance diamond and saves reading the whole DID document
     *        from here. Every service DID indexed under one address shares a controller
     *        (a key stays bound to the organisation that first claimed it), and the given
     *        service DID is active and indexed under the signer, so a non-zero result
     *        proves that its controller is operative. The result may be another service
     *        DID of the same organisation sharing the wallet, so it is not compared with
     *        the given one. Relies on the address index being backfilled: a service DID
     *        missing from it is rejected as not operative.
     *      - Governance diamond: `_isOrganisationOperative` on the controller, read from
     *        local storage, which is cheaper than walking the address index.
     */
    function _entityDidOf(
        bytes32 _serviceDid,
        address _signer
    ) internal view returns (bytes32 did_) {
        IServiceDidRegistry.ServiceDidRecord memory record;
        bool useCase = _isUseCase();
        if (useCase) {
            IServiceDidRegistry serviceDidRegistry = IServiceDidRegistry(
                address(_getIsbeFactory())
            );
            require(
                serviceDidRegistry.isServiceDidActive(_serviceDid),
                IProof.ServiceDidNotActive(_serviceDid)
            );
            record = serviceDidRegistry.getServiceDid(_serviceDid);
        } else {
            require(
                _isActiveServiceDid(_serviceDid),
                IProof.ServiceDidNotActive(_serviceDid)
            );
            record = _getServiceDid(_serviceDid);
        }
        require(
            _signingKeyAddress(record.pubKeyX, record.pubKeyY) == _signer,
            IProof.SignerNotServiceKey(_serviceDid, _signer)
        );
        did_ = record.controllerDid;
        require(
            useCase
                ? _isNotEmptyBytes32(
                    IServiceDidRegistry(address(_getIsbeFactory()))
                        .serviceDidOf(_signer)
                )
                : _isOrganisationOperative(did_),
            IProof.OrganisationNotOperative(did_)
        );
    }

    function _proofStorage()
        internal
        pure
        returns (ProofStorage storage storage_)
    {
        bytes32 position = _PROOF_STORAGE_POSITION;
        // slither-disable-start assembly
        // solhint-disable-next-line no-inline-assembly
        assembly {
            storage_.slot := position
        }
        // slither-disable-end assembly
    }

    /// @dev Shared by both flows: the record content never depends on the identity kind.
    function _storeRecord(
        IProof.EvidenceRecord storage _slot,
        address _signer,
        bytes32 _parentHash
    ) private returns (IProof.EvidenceRecord memory record_) {
        record_ = IProof.EvidenceRecord({
            signer: _signer,
            blockNumber: uint48(block.number),
            timestamp: uint48(_blockTimestamp()),
            parentHash: _parentHash
        });
        _slot.signer = record_.signer;
        _slot.blockNumber = record_.blockNumber;
        _slot.timestamp = record_.timestamp;
        _slot.parentHash = record_.parentHash;
    }

    function _isRegistered(
        IProof.EvidenceRecord storage _record
    ) private view returns (bool) {
        return _record.blockNumber != 0;
    }

    function _page(
        uint256 _total,
        uint256 _pageIndex,
        uint256 _pageLength
    ) private pure returns (uint256 start_, uint256 size_) {
        start_ = _pageIndex * _pageLength;
        uint256 end = start_ + _pageLength;
        if (end > _total) end = _total;
        size_ = start_ < end ? end - start_ : 0;
    }
}
