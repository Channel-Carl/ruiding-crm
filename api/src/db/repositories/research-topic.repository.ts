export type ResearchTopicRow = {
  id: number;
  parent_id: number | null;
  name: string;
  normalized_name: string;
  is_active: number;
  sort_order: number;
  row_version: number;
  created_at: string;
  updated_at: string;
};

export class ResearchTopicRepository {
  constructor(private readonly db: D1Database) {}

  findById(id: number): Promise<ResearchTopicRow | null> {
    return this.db.prepare('SELECT * FROM research_topic WHERE id = ?').bind(id).first<ResearchTopicRow>();
  }

  findByNormalizedName(normalizedName: string): Promise<ResearchTopicRow | null> {
    return this.db
      .prepare('SELECT * FROM research_topic WHERE normalized_name = ?')
      .bind(normalizedName)
      .first<ResearchTopicRow>();
  }

  listAll(): Promise<ResearchTopicRow[]> {
    return this.db
      .prepare('SELECT * FROM research_topic ORDER BY sort_order ASC, name ASC, id ASC')
      .all<ResearchTopicRow>()
      .then((result) => result.results);
  }
}
