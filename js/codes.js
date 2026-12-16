// PetFinder listing codes (PetFinder Adoption Prediction schema). Breed, state and color names were checked
// against breed_labels.csv, state_labels.csv and color_labels.csv in the competition data on 2026-12-16.
// The breed lists are a short subset of the 307 breeds, filtered by animal type.

export const TYPES = [[1, "Dog"], [2, "Cat"]];
export const GENDERS = [[1, "Male"], [2, "Female"], [3, "Mixed (group)"]];

export const BREEDS = {
  1: [[307, "Mixed Breed"], [103, "German Shepherd Dog"], [109, "Golden Retriever"], [141, "Labrador Retriever"],
      [179, "Poodle"], [205, "Shih Tzu"]],
  2: [[266, "Domestic Short Hair"], [265, "Domestic Medium Hair"], [264, "Domestic Long Hair"], [285, "Persian"],
      [292, "Siamese"], [307, "Mixed Breed"]],
};
export const DEFAULT_BREED = { 1: 307, 2: 266 };

export const COLORS = [[1, "Black"], [2, "Brown"], [3, "Golden"], [4, "Yellow"], [5, "Cream"], [6, "Gray"], [7, "White"]];
export const SIZES = [[1, "Small"], [2, "Medium"], [3, "Large"], [4, "Extra large"]];
export const FUR = [[1, "Short"], [2, "Medium"], [3, "Long"]];
export const YES_NO = [[1, "Yes"], [2, "No"], [3, "Not sure"]];
export const HEALTH = [[1, "Healthy"], [2, "Minor injury"], [3, "Serious injury"]];

export const STATES = [
  [41336, "Johor"], [41325, "Kedah"], [41367, "Kelantan"], [41401, "Kuala Lumpur"], [41415, "Labuan"],
  [41324, "Melaka"], [41332, "Negeri Sembilan"], [41335, "Pahang"], [41330, "Perak"], [41380, "Perlis"],
  [41327, "Pulau Pinang"], [41345, "Sabah"], [41342, "Sarawak"], [41326, "Selangor"], [41361, "Terengganu"],
];

export function nameOf(table, code) {
  const row = table.find(([c]) => c === Number(code));
  return row ? row[1] : "";
}

export function breedName(code) {
  return nameOf(BREEDS[1], code) || nameOf(BREEDS[2], code);
}
