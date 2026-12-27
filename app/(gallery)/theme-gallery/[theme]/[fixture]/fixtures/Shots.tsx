"use client";
import ServicesOverview from "@/app/components/admin/ServicesOverview";
import type { ServiceRole } from "@/app/components/admin/serviceCardModel";

const p = (name: string) => ({ _id: `m-${name}`, _ref: `m-${name}`, member_name: name, alias: name });
const v = (...names: string[]) => names.map(p);
const seats = (...pairs: [string, string][]) => pairs.map(([instrument, name], i) => ({ _key: `k${i}`, instrument, person: p(name) }));
const role = (id: string, _type: string, date: string, published: boolean, rest: object = {}) =>
  ({ _id: id, _type, _rev: "r", date, week: date, published, leads: [], bgvs: [], chorus: [], instruments: [], foh: [], ...rest }) as unknown as ServiceRole;

const MONTH = [
  role("a", "sunday_role", "2027-01-03", true, { leads: v("Daniela", "Iván"), bgvs: v("Susana", "Tomás", "Lilí"), chorus: v("Rebeca", "Elena", "Bruno", "Marcos"), instruments: seats(["Drums", "Luis"], ["Bass", "Pablo"], ["EG", "Maximiliano"], ["EG", "Gina"], ["Keys", "Elena"]) }),
  role("b", "saturday_role", "2027-01-09", true, { leads: v("Marcos"), bgvs: v("Susana", "Iván"), instruments: seats(["Drums", "Daniela"], ["EG", "Sebastián"], ["Keys", "Elena"], ["Sax", "Tomás"]), foh: [{ _key: "f", role: "Console", person: p("Rafa") }] }),
  role("c", "sunday_role", "2027-01-10", false, { leads: v("Tomás", "Lilí"), bgvs: v("Daniela", "Juan Carlos", "Bruno"), chorus: v("Rebeca", "Elena", "Iván", "Marcos"), instruments: seats(["Drums", "Luis"], ["Bass", "Pablo"], ["EG", "Alejandra"], ["AG", "Bruno"], ["Keys", "Elena"]) }),
  role("d", "special_role", "2027-01-15", false, { service_name: "Noche de alabanza", time: "19:30", leads: v("Rebeca"), chorus: v("Susana", "Tomás") }),
  role("e", "sunday_role", "2027-01-17", false),
];

export function Shots() {
  return (
    <ServicesOverview
      roles={MONTH}
      title="Enero 2027"
      reader={{ viewerId: "m-Daniela", todayIso: "2027-01-05", members: [{ _id: "m-Pablo", unavailableDates: ["2027-01-10"] }, { _id: "m-Lilí", unavailableDates: ["2027-01-10"] }] }}
      onClose={() => {}}
      onOpenService={() => {}}
    />
  );
}
