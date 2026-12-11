import { StorySkeleton } from '@/components/story/StorySkeleton';

/** Instant skeleton while a cold lookup runs: the story chrome on the Opener's first frame. */
export default function Loading() {
  return <StorySkeleton />;
}
