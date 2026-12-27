CREATE TABLE article_title_aliases (
  article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  PRIMARY KEY (article_id, title)
);
