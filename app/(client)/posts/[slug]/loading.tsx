import { SkeletonGroup, NavbarSkeleton } from "../../../components/ui/Skeleton";
import ArrivingSongPage from "@/app/components/song/ArrivingSongPage";
import SongPageAhead from "@/app/components/song/SongPageAhead";

// The song page's geometry before the song (`SongPageAhead`), so the real page replaces it without a jump. All 148 songs
// have a cover, so the placeholder is drawn always. The next song of a set comes with its name on (`ArrivingSongPage`).
export default function PostLoading() {
  return (
    <ArrivingSongPage>
      <SkeletonGroup label="Cargando la canción">
        <NavbarSkeleton />
        <SongPageAhead />
      </SkeletonGroup>
    </ArrivingSongPage>
  );
}
