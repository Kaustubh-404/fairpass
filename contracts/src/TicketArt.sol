// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {ITicketArt} from "./interfaces/ITicketArt.sol";

interface IFairPassReader {
    function getTicket(uint256 ticketId)
        external
        view
        returns (uint256 eventId, address holder, uint256 refundValue, bool used, uint256 listedPrice);
    function titleOf(uint256 eventId) external view returns (string memory);
    function startOf(uint256 eventId) external view returns (uint32 start, bool cancelled);
}

/// @title TicketArt
/// @notice Fully onchain ticket metadata and SVG for FairPass tickets. Stateless: it reads the
///         FairPass core it is given.
contract TicketArt is ITicketArt {
    using Strings for uint256;

    function tokenURI(address core, uint256 ticketId) external view returns (string memory) {
        IFairPassReader fp = IFairPassReader(core);
        (uint256 eventId,, uint256 refundValue, bool used,) = fp.getTicket(ticketId);
        string memory title = _escape(fp.titleOf(eventId));
        (uint32 start, bool cancelled) = fp.startOf(eventId);
        string memory state = cancelled ? "CANCELLED" : used ? "USED" : "VALID";
        string memory when = _date(start);

        string memory svg = string.concat(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 560" font-family="Helvetica,Arial,sans-serif">',
            '<rect width="400" height="560" rx="28" fill="#0E0F13"/>',
            '<rect x="16" y="16" width="368" height="528" rx="20" fill="none" stroke="#2A2D36"/>',
            '<text x="36" y="70" fill="#C8F169" font-size="15" letter-spacing="3">FAIRPASS</text>',
            '<text x="36" y="132" fill="#F4F4F1" font-size="26" font-weight="700">',
            _clip(title, 22),
            "</text>",
            '<text x="36" y="170" fill="#9A9DA8" font-size="15">',
            when,
            " UTC</text>",
            '<line x1="36" y1="300" x2="364" y2="300" stroke="#2A2D36" stroke-dasharray="6 6"/>',
            '<text x="36" y="350" fill="#9A9DA8" font-size="13">TICKET</text>',
            '<text x="36" y="384" fill="#F4F4F1" font-size="30" font-weight="700">#',
            ticketId.toString(),
            "</text>",
            '<text x="36" y="470" fill="',
            used || cancelled ? "#9A9DA8" : "#C8F169",
            '" font-size="20" font-weight="700">',
            state,
            "</text>",
            '<text x="36" y="510" fill="#5F6270" font-size="11">Rules locked in TapeOut chips on X Layer</text>',
            "</svg>"
        );

        string memory json = string.concat(
            '{"name":"FairPass #',
            ticketId.toString(),
            " - ",
            title,
            '","description":"A FairPass ticket. Its resale cap, refunds, payout and door rules are locked in public TapeOut chips on X Layer and cannot be changed by anyone.",',
            '"image":"data:image/svg+xml;base64,',
            Base64.encode(bytes(svg)),
            '","attributes":[{"trait_type":"Event","value":"',
            eventId.toString(),
            '"},{"trait_type":"Status","value":"',
            state,
            '"},{"trait_type":"Refund value (units)","value":"',
            refundValue.toString(),
            '"}]}'
        );
        return string.concat("data:application/json;base64,", Base64.encode(bytes(json)));
    }

    /// @dev Escapes characters that would break JSON or SVG.
    function _escape(string memory s) internal pure returns (string memory) {
        bytes memory b = bytes(s);
        bytes memory out = new bytes(b.length * 6);
        uint256 j;
        for (uint256 i; i < b.length; ++i) {
            bytes1 c = b[i];
            bytes memory rep;
            if (c == '"') rep = "&quot;";
            else if (c == "&") rep = "&amp;";
            else if (c == "<") rep = "&lt;";
            else if (c == ">") rep = "&gt;";
            else if (c == "\\") rep = "&#92;";
            else if (uint8(c) < 0x20) rep = " ";
            if (rep.length == 0) {
                out[j++] = c;
            } else {
                for (uint256 k; k < rep.length; ++k) {
                    out[j++] = rep[k];
                }
            }
        }
        assembly {
            mstore(out, j)
        }
        return string(out);
    }

    /// @dev Clips to roughly `max` visible characters without splitting an escape or UTF-8 sequence.
    function _clip(string memory s, uint256 max) internal pure returns (string memory) {
        bytes memory b = bytes(s);
        if (b.length <= max) return s;
        uint256 cut = max;
        while (cut > 0 && (uint8(b[cut]) & 0xC0) == 0x80) cut--;
        for (uint256 i = cut; i > 0 && i + 6 > cut; i--) {
            if (b[i - 1] == "&") {
                cut = i - 1;
                break;
            }
        }
        bytes memory out = new bytes(cut + 3);
        for (uint256 i; i < cut; ++i) {
            out[i] = b[i];
        }
        out[cut] = ".";
        out[cut + 1] = ".";
        out[cut + 2] = ".";
        return string(out);
    }

    /// @dev yyyy-mm-dd hh:mm from a unix timestamp (civil-from-days, Howard Hinnant).
    function _date(uint256 ts) internal pure returns (string memory) {
        uint256 z = ts / 86400 + 719468;
        uint256 era = z / 146097;
        uint256 doe = z - era * 146097;
        uint256 yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
        uint256 doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        uint256 mp = (5 * doy + 2) / 153;
        uint256 d = doy - (153 * mp + 2) / 5 + 1;
        uint256 m = mp < 10 ? mp + 3 : mp - 9;
        uint256 y = yoe + era * 400 + (m <= 2 ? 1 : 0);
        uint256 secs = ts % 86400;
        return string.concat(
            y.toString(), "-", _two(m), "-", _two(d), " ", _two(secs / 3600), ":", _two((secs % 3600) / 60)
        );
    }

    function _two(uint256 v) private pure returns (string memory) {
        return v < 10 ? string.concat("0", v.toString()) : v.toString();
    }
}
