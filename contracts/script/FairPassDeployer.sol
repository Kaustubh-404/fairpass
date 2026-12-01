// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {FairPass} from "../src/FairPass.sol";
import {RuleChips} from "../src/RuleChips.sol";
import {TicketArt} from "../src/TicketArt.sol";
import {ITicketArt} from "../src/interfaces/ITicketArt.sol";

interface ITapeOutFactoryAdmin {
    /// @dev Since the late-2026 factory upgrade this is non-payable and charges `deployFee` in BEM.
    function createCPU(string calldata name, string calldata symbol, string calldata story, uint256 supply, uint256 mintPrice)
        external
        returns (address transistors, address circuits);
    function deployFee() external view returns (uint256);
    function bem() external view returns (address);
    function transistorBeacon() external view returns (address);
    function cpuCount() external view returns (uint256);
    function cpus(uint256 i) external view returns (address);
}

interface ITransistors {
    function mint(uint256 id, uint256 amount) external payable;
    function protocolFee() external view returns (uint256);
    function mintPrice() external view returns (uint256);
    function supplyCap() external view returns (uint256);
    function minted() external view returns (uint256);
    function balanceOf(address who, uint256 id) external view returns (uint256);
}

interface IERC20Approve {
    function approve(address spender, uint256 amount) external returns (bool);
    function balanceOf(address who) external view returns (uint256);
}

interface ICircuitsAdmin {
    function tapeout(bytes calldata nl, uint32 nIn, uint32 nOut) external payable returns (uint256 id);
    function TAPEOUT_FEE() external view returns (uint256);
    function transistors() external view returns (address);
}

/// @notice Shared deployment logic for the mainnet script and the fork rehearsal test.
abstract contract FairPassDeployer is Script {
    address internal constant FACTORY = 0x1f09DAeFA827f02CBb40967cc91b259763760761;
    address internal constant USDT0 = 0x779Ded0c9e1022225f8E0630b35a9b54bE713736;
    address internal constant USDG = 0x4ae46a509F6b1D9056937BA4500cb143933D2dc8;
    address internal constant USDC = 0x74b7F16337b8972027F6196A17a631aC6dE26d22;

    string internal constant CPU_NAME = "FairPass";
    string internal constant CPU_SYMBOL = "FAIR";
    string internal constant CPU_STORY =
        "FairPass rule chips: event tickets whose sale, resale cap, refunds, payout and door rules nobody can change.";
    uint256 internal constant CPU_SUPPLY = 1_000_000;

    struct Chip {
        string key;
        bytes netlist;
        bytes32 netlistHash;
        uint32 nIn;
        uint32 nOut;
        uint256 nand;
        uint256 latch;
    }

    struct Deployment {
        address transistors;
        address circuits;
        uint256 saleId;
        uint256 resaleId;
        uint256 escrowId;
        uint256 doorId;
        address art;
        address fairpass;
        address tickets;
    }

    function _loadChip(string memory key) internal view returns (Chip memory c) {
        string memory json = vm.readFile(string.concat(vm.projectRoot(), "/../circuits/out/", key, ".json"));
        c.key = key;
        c.netlist = vm.parseJsonBytes(json, ".netlist");
        c.netlistHash = vm.parseJsonBytes32(json, ".netlistHash");
        c.nIn = uint32(vm.parseJsonUint(json, ".nIn"));
        c.nOut = uint32(vm.parseJsonUint(json, ".nOut"));
        c.nand = vm.parseJsonUint(json, ".nand");
        c.latch = vm.parseJsonUint(json, ".latch");
        require(keccak256(c.netlist) == c.netlistHash, "chip artifact hash mismatch");
    }

    bytes32 internal constant BEACON_SLOT = 0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50;

    /// @dev True if the transistors contract runs the original implementation (fees in OKB);
    ///      processors created after the factory upgrade charge their fees in BEM.
    function _okbFees(address transistors) internal view returns (bool) {
        address beacon = address(uint160(uint256(vm.load(transistors, BEACON_SLOT))));
        return beacon == ITapeOutFactoryAdmin(FACTORY).transistorBeacon();
    }

    function _mintTransistors(address transistors, uint256 id, uint256 amount) internal {
        if (amount == 0) return;
        ITransistors t = ITransistors(transistors);
        uint256 cost = amount * t.mintPrice() + t.protocolFee();
        if (_okbFees(transistors)) {
            t.mint{value: cost}(id, amount);
        } else {
            IERC20Approve(ITapeOutFactoryAdmin(FACTORY).bem()).approve(transistors, cost);
            t.mint(id, amount);
        }
    }

    /// @dev Tapes out the four chips and deploys TicketArt + FairPass. With `processor == 0` it
    ///      first creates a dedicated "FairPass" processor (fee in BEM); otherwise it publishes
    ///      the chips on that existing processor. Every TapeOut fee is read live. `operator` is
    ///      the account sending the transactions (prank or broadcast).
    function _deployAll(address operator, address treasury, address processor) internal returns (Deployment memory d) {
        Chip[4] memory chips = [_loadChip("sale"), _loadChip("resale"), _loadChip("escrow"), _loadChip("door")];
        uint256 nand;
        uint256 latch;
        for (uint256 i; i < 4; ++i) {
            nand += chips[i].nand;
            latch += chips[i].latch;
        }

        ITapeOutFactoryAdmin f = ITapeOutFactoryAdmin(FACTORY);
        if (processor == address(0)) {
            IERC20Approve(f.bem()).approve(FACTORY, f.deployFee());
            (d.transistors, d.circuits) = f.createCPU(CPU_NAME, CPU_SYMBOL, CPU_STORY, CPU_SUPPLY, 0);
        } else {
            d.circuits = processor;
            d.transistors = ICircuitsAdmin(processor).transistors();
        }

        ITransistors t = ITransistors(d.transistors);
        uint256 haveNand = t.balanceOf(operator, 0);
        uint256 haveLatch = t.balanceOf(operator, 1);
        _mintTransistors(d.transistors, 0, nand > haveNand ? nand - haveNand : 0);
        _mintTransistors(d.transistors, 1, latch > haveLatch ? latch - haveLatch : 0);
        require(t.balanceOf(operator, 0) >= nand && t.balanceOf(operator, 1) >= latch, "transistors not minted");

        ICircuitsAdmin c = ICircuitsAdmin(d.circuits);
        uint256 fee = c.TAPEOUT_FEE();
        d.saleId = c.tapeout{value: fee}(chips[0].netlist, chips[0].nIn, chips[0].nOut);
        d.resaleId = c.tapeout{value: fee}(chips[1].netlist, chips[1].nIn, chips[1].nOut);
        d.escrowId = c.tapeout{value: fee}(chips[2].netlist, chips[2].nIn, chips[2].nOut);
        d.doorId = c.tapeout{value: fee}(chips[3].netlist, chips[3].nIn, chips[3].nOut);

        d.art = address(new TicketArt());
        address[] memory tokens = new address[](3);
        tokens[0] = USDT0;
        tokens[1] = USDG;
        tokens[2] = USDC;
        FairPass fp = new FairPass(
            FairPass.Config({
                factory: FACTORY,
                circuits: d.circuits,
                sale: RuleChips.ChipRef(d.saleId, chips[0].netlistHash),
                resale: RuleChips.ChipRef(d.resaleId, chips[1].netlistHash),
                escrow: RuleChips.ChipRef(d.escrowId, chips[2].netlistHash),
                door: RuleChips.ChipRef(d.doorId, chips[3].netlistHash),
                tokens: tokens,
                treasury: treasury,
                art: ITicketArt(d.art)
            })
        );
        d.fairpass = address(fp);
        d.tickets = address(fp.TICKETS());
    }

    struct Quote {
        uint256 okb; // TapeOut fees payable in OKB (gas excluded)
        uint256 bem; // TapeOut fees payable in BEM (8 decimals)
        uint256 nand;
        uint256 latch;
    }

    /// @dev Live TapeOut fee quote for `_deployAll` with the same `processor` argument.
    function _quote(address processor) internal view returns (Quote memory q) {
        string[4] memory keys = ["sale", "resale", "escrow", "door"];
        for (uint256 i; i < 4; ++i) {
            Chip memory c = _loadChip(keys[i]);
            q.nand += c.nand;
            q.latch += c.latch;
        }
        ITapeOutFactoryAdmin f = ITapeOutFactoryAdmin(FACTORY);
        address circuits = processor;
        if (circuits == address(0)) {
            // A new processor charges createCPU and each mint call in BEM; mintPrice is 0.
            q.bem = f.deployFee();
            circuits = f.cpus(f.cpuCount() - 1);
            q.bem += 2 * ITransistors(ICircuitsAdmin(circuits).transistors()).protocolFee();
        } else {
            ITransistors t = ITransistors(ICircuitsAdmin(processor).transistors());
            uint256 cost = (q.nand + q.latch) * t.mintPrice() + 2 * t.protocolFee();
            if (_okbFees(address(t))) q.okb += cost;
            else q.bem += cost;
            require(t.minted() + q.nand + q.latch <= t.supplyCap(), "processor supply too small");
        }
        q.okb += 4 * ICircuitsAdmin(circuits).TAPEOUT_FEE();
    }
}
