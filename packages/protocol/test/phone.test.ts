/** The lines a phone signs and seals, fixed: apps/mac/Tests/PiopioPhoneKitTests/PhoneWireTests.swift has the same ones. */
import { createHmac } from "node:crypto";
import { expect, test } from "vitest";
import { phoneAcceptedText, phoneRequestText, phoneSealText } from "../src/index.js";

test("the phone and the Mac sign and seal the same lines", () => {
	const hmac = (text: string) => createHmac("sha256", Buffer.alloc(32, 7)).update(text).digest("base64url");
	expect(phoneRequestText("ph_1", "mac_1", { epoch: "e1", nonce: "n1", at: 1_766_300_000_000, call: '{"method":"sessions.list","params":{}}' })).toBe('piopio-phone-v1\nph_1\nmac_1\ne1\nn1\n1766300000000\n{"method":"sessions.list","params":{}}');
	expect(hmac(phoneSealText("c1", "BKey", "Ana’s iPhone"))).toBe("o4TtccMtm27zFladeSx8IFxULSA021fzrJgJK-4OL0o");
	expect(hmac(phoneAcceptedText("c1", "ph_1", "mac_1"))).toBe("OCPU6Jig8d0mf59I151SYg1MUvHgGb1X1p_Ui_tYCf0");
});
