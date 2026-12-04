-- Phase 27.260: covering indexes for reaction scores.
-- The popular comment sort and post scores sum reactions per comment/post by
-- type; with (commentId, type) the sum is an index-only scan. The old
-- single-column indexes are prefixes of the new ones and are dropped.
DROP INDEX "Reaction_commentId_idx";
DROP INDEX "Reaction_postId_idx";

CREATE INDEX "Reaction_commentId_type_idx" ON "Reaction"("commentId", "type");
CREATE INDEX "Reaction_postId_type_idx" ON "Reaction"("postId", "type");
