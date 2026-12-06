import { publicationsApi } from "@/lib/api";

type Actor = { id: string; role: string } | null;
type Publication = { id: string; title: string; authorId?: string; status: string; draftData?: unknown };
export type DraftAction = "delete" | "delete-review" | "discard";

const editorRoles = ["SUPERADMIN", "SEKJEN", "PUBLIKASI_ADMIN", "PUBLIKASI_EDITOR"];
const isEditor = (user: Actor) => !!user && editorRoles.includes(user.role);
const isOwnerWriter = (publication: Publication, user: Actor) => user?.role === "PUBLIKASI_WRITER" && user.id === publication.authorId;

export function draftActionFor(publication: Publication | null, user: Actor): DraftAction | null {
  if (!publication || !user) return null;
  if (publication.status === "DRAFT" && (isEditor(user) || isOwnerWriter(publication, user))) return "delete";
  if (publication.status === "REVIEW" && isEditor(user)) return "delete-review";
  if (publication.status === "PUBLISHED" && publication.draftData && isEditor(user)) return "discard";
  return null;
}

export function canDeleteDraftVersion(publication: Publication | null, user: Actor, version: { isPublished: boolean; isCurrent: boolean }): boolean {
  return !!publication && !version.isPublished && !version.isCurrent && (isEditor(user) || isOwnerWriter(publication, user));
}

export const draftLabel = (action: DraftAction) => action === "delete" ? "Hapus draf" : action === "delete-review" ? "Hapus naskah reviu" : "Buang revisi draf";

export function confirmDraftAction(publication: Publication, action: DraftAction) {
  const explanation = action === "discard"
    ? "Hanya revisi metadata yang belum terbit yang dibuang. Publikasi aktif, permalink, dan riwayat versi tetap tersedia."
    : action === "delete-review"
      ? "Naskah yang sedang direviu dan draf versinya akan dihapus permanen dari CMS. Naskah ini berstatus REVIEW dan tidak sedang terbit. Kode publikasi tidak akan digunakan kembali."
      : "Draf publikasi dan draf versinya akan dihapus permanen dari CMS. Kode publikasi tidak akan digunakan kembali.";
  return window.confirm(`${draftLabel(action)} “${publication.title}”?\n\n${explanation}`);
}

export function executeDraftAction(id: string, action: DraftAction) {
  return action === "delete" ? publicationsApi.deleteDraft(id) : action === "delete-review" ? publicationsApi.deleteReview(id) : publicationsApi.discardDraftRevision(id);
}
