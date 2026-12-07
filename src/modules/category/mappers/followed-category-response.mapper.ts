import type { FollowedCategoryRow } from '../domain/ports';
import type { FollowedCategoryItemDto } from '../dto/response/followed-category-item.dto';

export class FollowedCategoryResponseMapper {
  static toItem(item: FollowedCategoryRow): FollowedCategoryItemDto {
    return {
      categoryId: item.categoryId,
      name: item.name,
      slug: item.slug,
      imageUrl: item.imageUrl,
      description: item.description,
      followedAt: item.followedAt,
    };
  }
}
