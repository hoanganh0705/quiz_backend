import type { FollowedTagRow } from '../domain/ports';
import type { FollowedTagItemDto } from '../dto/response/followed-tag-item.dto';

export class FollowedTagResponseMapper {
  static toItem(row: FollowedTagRow): FollowedTagItemDto {
    return {
      tagId: row.tagId,
      name: row.name,
      slug: row.slug,
      followedAt: row.followedAt,
    };
  }
}
