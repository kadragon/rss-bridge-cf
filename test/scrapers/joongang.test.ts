import { describe, expect, it } from "vitest";
import { JoongangScraper } from "../../src/scrapers/joongang";

describe("JoongangScraper", () => {
	const scraper = new JoongangScraper();

	it("has correct newspaper name", () => {
		expect(scraper.name).toBe("중앙일보");
	});

	describe("parse", () => {
		it("extracts articles from story_list ul with li items", () => {
			const html = `
				<ul class="story_list">
					<li class="card">
						<figure class="card_image"><a href="https://www.joongang.co.kr/article/123">
							<img loading="lazy" src="https://img.joongang.co.kr/photo1.jpg" alt="첫 번째 사설">
						</a></figure>
						<div class="card_body">
							<strong class="title">사설</strong>
							<h2 class="headline">
								<a href="https://www.joongang.co.kr/article/123">첫 번째 사설</a>
							</h2>
							<p class="description">
							</p>
							<div class="meta"><p class="date">2026.03.14 00:34</p></div>
						</div>
					</li>
					<li class="card">
						<div class="card_body">
							<h2 class="headline"><a href="https://www.joongang.co.kr/article/456">두 번째 사설</a></h2>
							<div class="meta"><p class="date">2026.03.14 01:00</p></div>
						</div>
					</li>
				</ul>
			`;
			expect(scraper.parse(html)).toEqual([
				{
					title: "첫 번째 사설",
					url: "https://www.joongang.co.kr/article/123",
					summary: null,
					published_at: "2026-03-14T00:34:00+09:00",
					image_url: "https://img.joongang.co.kr/photo1.jpg",
				},
				{
					title: "두 번째 사설",
					url: "https://www.joongang.co.kr/article/456",
					summary: null,
					published_at: "2026-03-14T01:00:00+09:00",
					image_url: null,
				},
			]);
		});

		it("returns empty when story_list exists but no headline match", () => {
			const html = `
				<ul class="story_list">
					<li>
						<p>No headline here</p>
					</li>
				</ul>
			`;
			const articles = scraper.parse(html);
			expect(articles).toHaveLength(0);
		});

		it("falls back to card divs when story_list has no items", () => {
			const html = `
				<div class="card">
					<a href="/article/789">카드 기사 제목</a>
					<p class="date">2026.03.14 02:10</p>
					<img src="/photo789.jpg" />
				</div></div>
			`;
			expect(scraper.parse(html)).toEqual([
				{
					title: "카드 기사 제목",
					url: "https://www.joongang.co.kr/article/789",
					summary: null,
					published_at: "2026-03-14T02:10:00+09:00",
					image_url: "https://www.joongang.co.kr/photo789.jpg",
				},
			]);
		});

		it("returns empty for HTML with no matches", () => {
			const html = "<html><body>Hello</body></html>";
			const articles = scraper.parse(html);
			expect(articles).toHaveLength(0);
		});

		it("resolves relative URLs to absolute", () => {
			const html = `
				<ul class="story_list">
					<li>
						<h2 class="headline"><a href="/article/123">상대 경로 테스트</a></h2>
					</li>
				</ul>
			`;
			const articles = scraper.parse(html);
			expect(articles).toHaveLength(1);
			expect(articles[0].url).toBe("https://www.joongang.co.kr/article/123");
		});

		it("extracts date from date class paragraph", () => {
			const html = `
				<ul class="story_list">
					<li>
						<h2 class="headline"><a href="/article/200">제목</a></h2>
						<p class="date">2026.03.14 00:34</p>
					</li>
				</ul>
			`;
			const articles = scraper.parse(html);
			expect(articles).toHaveLength(1);
			expect(articles[0].published_at).toBe("2026-03-14T00:34:00+09:00");
		});
	});
});
