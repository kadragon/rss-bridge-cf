import { expect, it } from "vitest";
import { getAllScrapers } from "../../src/scrapers/index";

it("allows previews only from each newspaper's article origin", () => {
	expect(getAllScrapers().map(({ name, origin }) => [name, origin])).toEqual([
		["중앙일보", "https://www.joongang.co.kr"],
		["조선일보", "https://www.chosun.com"],
		["동아일보", "https://www.donga.com"],
		["한겨레", "https://www.hani.co.kr"],
		["경향신문", "https://www.khan.co.kr"],
	]);
});
