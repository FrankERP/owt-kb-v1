/** @vitest-environment jsdom */
// The panel's form for an instrument rule (ADR-0103): one mark per person, one card per instrument and day.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MotionProvider } from "@/app/components/ui/MotionProvider";
import { installMotionTestEnv } from "@/app/components/ui/__tests__/motionTestSetup";
import { InstrumentRuleForm } from "../InstrumentRuleForm";
import type { InstrumentRule } from "../plannerModel";

installMotionTestEnv();
afterEach(cleanup);

const member = (id: string, name: string, instruments: string[]) =>
  ({ _id: id, member_name: name, memberType: ["instrumento"], instruments });
const MEMBERS = [member("a", "Ana", ["EG"]), member("b", "Bruno", ["EG"]), member("d", "Diego", ["Bass"])];
const SAVED: InstrumentRule = { id: "in-1", instrument: "EG", day: "Sat", seats: 2, first: ["Ana", "Bruno"], never: [] };

function mount(over: { siblings?: InstrumentRule[]; initialValues?: InstrumentRule; members?: typeof MEMBERS } = {}) {
  const onAdd = vi.fn();
  render(
    <MotionProvider>
      <InstrumentRuleForm members={MEMBERS} siblings={[]} newId={() => "in-new"} onAdd={onAdd} onCancel={vi.fn()} {...over} />
    </MotionProvider>,
  );
  return onAdd;
}
const choose = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const mark = (group: string, option: string) =>
  fireEvent.click(within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", { name: option }));
const submit = (name = "Agregar instrumento") => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("InstrumentRuleForm", () => {
  it("builds «two people, these two first»", () => {
    const onAdd = mount();
    choose("Instrumento", "EG");
    choose("Cuántas personas", "2");
    mark("Ana en EG en sábado", "Primero");
    mark("Bruno en EG en sábado", "Primero");
    fireEvent.click(submit());
    expect(onAdd).toHaveBeenCalledWith({ ...SAVED, id: "in-new" });
  });

  it("keeps the order in which people were marked «Primero», and a saved one", () => {
    const onAdd = mount({ initialValues: { ...SAVED, first: ["Bruno", "Ana"] } });
    fireEvent.click(submit("Guardar cambios"));
    expect(onAdd).toHaveBeenLastCalledWith({ ...SAVED, first: ["Bruno", "Ana"] });
    mark("Bruno en EG en sábado", "Normal");
    mark("Bruno en EG en sábado", "Primero");
    fireEvent.click(submit("Guardar cambios"));
    expect(onAdd).toHaveBeenLastCalledWith({ ...SAVED, first: ["Ana", "Bruno"] });
  });

  it("lists only who plays the instrument, and says who is left when the rule bars them", () => {
    const onAdd = mount();
    choose("Instrumento", "Bass");
    expect(screen.queryByText("Ana")).toBeNull();
    mark("Diego en Bass en sábado", "Nunca");
    expect(screen.getByText(/nadie más lo toca/)).toBeTruthy();
    fireEvent.click(submit());
    expect(onAdd).toHaveBeenCalledWith({ id: "in-new", instrument: "Bass", day: "Sat", seats: 1, first: [], never: ["Diego"] });
  });

  it("refuses a rule that says nothing, and a second card for the same instrument and day", () => {
    mount({ siblings: [SAVED] });
    choose("Instrumento", "Bass");
    expect(submit().disabled).toBe(true);
    choose("Instrumento", "EG");
    choose("Cuántas personas", "2");
    expect(submit().disabled).toBe(true);
    expect(screen.getByText(/Ya hay una regla para EG en sábado/)).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Domingo" }));
    expect(submit().disabled).toBe(false);
  });

  it("editing keeps the id and shows a named person who no longer plays it", () => {
    const onAdd = mount({ initialValues: SAVED, members: [member("a", "Ana", []), MEMBERS[1]] });
    mark("Ana en EG en sábado", "Normal");
    fireEvent.click(submit("Guardar cambios"));
    expect(onAdd).toHaveBeenCalledWith({ ...SAVED, first: ["Bruno"] });
  });
});
