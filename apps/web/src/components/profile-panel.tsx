"use client";

import { useEffect, useState, type FormEvent } from "react";

interface Profile {
  address: string | null;
  city: string;
  diet: string;
  allergens: string[];
  budget: number | null;
}

const cities = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const diets = [
  { value: "veg", label: "Vegetarian" },
  { value: "jain", label: "Jain" },
  { value: "eggetarian", label: "Eggetarian" },
  { value: "nonveg", label: "Non-vegetarian" },
];
const allergens = [
  { value: "dairy", label: "Dairy" },
  { value: "egg", label: "Egg" },
  { value: "gluten", label: "Gluten" },
  { value: "peanut", label: "Peanut" },
  { value: "shellfish", label: "Shellfish" },
  { value: "soy", label: "Soy" },
  { value: "tree_nut", label: "Tree nut" },
];

function isProfile(value: unknown): value is Profile {
  return typeof value === "object" &&
    value !== null &&
    "address" in value &&
    (typeof value.address === "string" || value.address === null) &&
    "city" in value &&
    typeof value.city === "string" &&
    "diet" in value &&
    typeof value.diet === "string" &&
    "allergens" in value &&
    Array.isArray(value.allergens) &&
    value.allergens.every((item) => typeof item === "string") &&
    "budget" in value &&
    (typeof value.budget === "number" || value.budget === null);
}

function errorMessage(value: unknown, fallback: string): string {
  if (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof value.error === "string"
  ) {
    return value.error;
  }
  return fallback;
}

export function ProfilePanel() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saved, setSaved] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError("");
    void (async () => {
      try {
        const response = await fetch("/api/profile", { cache: "no-store" });
        const result: unknown = await response.json();
        if (!response.ok) {
          throw new Error(errorMessage(result, "Could not load your profile."));
        }
        if (!isProfile(result)) {
          throw new Error("The profile response was invalid.");
        }
        if (active) setProfile(result);
      } catch (error) {
        if (active) {
          setLoadError(error instanceof Error ? error.message : "Could not load your profile.");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [reload]);

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profile || saving) return;

    setSaving(true);
    setSaveError("");
    setSaved(false);
    const form = new FormData(event.currentTarget);
    const budgetValue = String(form.get("budget") ?? "").trim();
    const updated: Profile = {
      ...profile,
      address: String(form.get("address") ?? "").trim() || null,
      city: String(form.get("city") ?? ""),
      diet: String(form.get("diet") ?? ""),
      allergens: form.getAll("allergens").map(String),
      budget: budgetValue === "" ? null : Number(budgetValue),
    };

    try {
      const response = await fetch("/api/profile", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(updated),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        throw new Error(errorMessage(result, "Could not save your profile."));
      }
      if (!isProfile(result)) {
        throw new Error("The updated profile response was invalid.");
      }
      setProfile(result);
      setSaved(true);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not save your profile.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="profile-title" className="side-card scroll-panel">
      <h2 id="profile-title">Your profile</h2>
      {loading && <p role="status">Loading your profile...</p>}
      {!loading && loadError && (
        <div className="panel-error" role="alert">
          <p>{loadError}</p>
          <button className="button-secondary" onClick={() => setReload((value) => value + 1)}>
            Try again
          </button>
        </div>
      )}
      {!loading && !loadError && profile && (
        <form className="profile-form" onSubmit={saveProfile}>
          <label>
            Delivery address
            <input
              autoComplete="street-address"
              name="address"
              onChange={(event) => {
                setProfile({ ...profile, address: event.target.value || null });
                setSaved(false);
              }}
              placeholder="City centre if left blank"
              value={profile.address ?? ""}
            />
          </label>
          <label>
            City
            <select
              name="city"
              onChange={(event) => {
                setProfile({ ...profile, city: event.target.value });
                setSaved(false);
              }}
              value={profile.city}
            >
              {cities.map((city) => <option key={city} value={city}>{city}</option>)}
            </select>
          </label>
          <label>
            Diet
            <select
              name="diet"
              onChange={(event) => {
                setProfile({ ...profile, diet: event.target.value });
                setSaved(false);
              }}
              value={profile.diet}
            >
              {diets.map((diet) => (
                <option key={diet.value} value={diet.value}>{diet.label}</option>
              ))}
            </select>
          </label>
          <fieldset className="allergen-options">
            <legend>Allergens to avoid</legend>
            {allergens.map((allergen) => (
              <label className="checkbox-option" key={allergen.value}>
                <input
                  checked={profile.allergens.includes(allergen.value)}
                  name="allergens"
                  onChange={(event) => {
                    const selected = event.target.checked
                      ? [...profile.allergens, allergen.value]
                      : profile.allergens.filter((item) => item !== allergen.value);
                    setProfile({ ...profile, allergens: selected });
                    setSaved(false);
                  }}
                  type="checkbox"
                  value={allergen.value}
                />
                {allergen.label}
              </label>
            ))}
          </fieldset>
          <label>
            Default budget (₹)
            <input
              min="0"
              name="budget"
              onChange={(event) => {
                const value = event.target.value;
                setProfile({ ...profile, budget: value === "" ? null : Number(value) });
                setSaved(false);
              }}
              placeholder="No limit"
              step="1"
              type="number"
              value={profile.budget ?? ""}
            />
          </label>
          {saveError && <p className="form-error" role="alert">{saveError}</p>}
          {saved && <p className="form-success" role="status">Profile saved.</p>}
          <button disabled={saving} type="submit">
            {saving ? "Saving..." : "Save profile"}
          </button>
        </form>
      )}
    </section>
  );
}
