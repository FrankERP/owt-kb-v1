/** @vitest-environment jsdom */
// The album cover in the admin song form (ADR-0088). Before 2026-12-10 the form had no cover field, so a
// song made in Canciones had none until someone uploaded it in the Studio. The field shows only where the
// caller sends the file after the save (`withCover`); the picked file reaches `onSubmit` and never the
// JSON payload, which the iPhone and the chat share.

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SongForm, blankForm, buildPayload, songToForm, type FormState } from "../SongFormModal";

afterEach(cleanup);
beforeEach(() => {
  // jsdom has no object URLs.
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

function form(props: { withCover?: boolean; onSubmit?: (f: FormState) => void; initial?: Partial<FormState> }) {
  return (
    <SongForm
      initial={{ title: "Venid Fieles Todos", ...props.initial }}
      allTags={[]}
      allAuthors={[]}
      onSubmit={props.onSubmit ?? vi.fn()}
      onClose={vi.fn()}
      loading={false}
      canCreateTag={async () => null}
      canCreateAuthor={async () => null}
      withCover={props.withCover}
    />
  );
}

const input = () => document.querySelector<HTMLInputElement>('input[type="file"]');

describe("SongForm cover", () => {
  it("is not offered where the caller does not send it (the setlist's quick create)", () => {
    render(form({}));
    expect(input()).toBeNull();
    expect(screen.queryByText("Portada")).toBeNull();
  });

  it("hands the picked image to onSubmit, with a preview, and keeps it out of the JSON payload", () => {
    const onSubmit = vi.fn();
    render(form({ withCover: true, onSubmit }));
    expect(screen.getByText("Sin portada")).not.toBeNull();
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], "album.jpg", { type: "image/jpeg" });
    fireEvent.change(input()!, { target: { files: [file] } });
    expect(screen.getByText("album.jpg")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Cambiar portada" })).not.toBeNull();

    fireEvent.submit(input()!.closest("form")!);
    const submitted = onSubmit.mock.calls[0][0] as FormState;
    expect(submitted.coverFile).toBe(file);
    expect(Object.keys(buildPayload(submitted))).not.toContain("coverFile");
    expect(Object.keys(buildPayload(submitted))).not.toContain("coverUrl");
  });

  it("refuses a file the writer would refuse, and keeps no file", () => {
    const onSubmit = vi.fn();
    render(form({ withCover: true, onSubmit }));
    fireEvent.change(input()!, { target: { files: [new File(["x"], "a.heic", { type: "image/heic" })] } });
    expect(screen.getByRole("alert").textContent).toMatch(/JPEG, PNG, WebP o GIF/);
    fireEvent.submit(input()!.closest("form")!);
    expect((onSubmit.mock.calls[0][0] as FormState).coverFile).toBeNull();
  });

  it("shows a song's stored cover when editing", () => {
    const initial = songToForm({ title: "x", coverUrl: "https://cdn.sanity.io/images/p/d/a.jpg" });
    render(form({ withCover: true, initial }));
    const img = document.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("https://cdn.sanity.io/images/p/d/a.jpg?w=400&h=400&fit=crop&fm=jpg");
    expect(screen.getByRole("button", { name: "Cambiar portada" })).not.toBeNull();
  });

  it("a blank form has no cover", () => {
    expect(blankForm()).toMatchObject({ coverUrl: "", coverFile: null });
  });
});
