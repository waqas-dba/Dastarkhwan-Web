/**
 * D4c address-by-inference dataset: major Pakistan / AJK / GB cities
 * with their district and province/region, so onboarding can ask the
 * city first and offer district + province as a CONFIRM-prefill
 * (never a silent fill — the owner sees and can change both).
 *
 * Deliberately small and static: it ships inside the lazy onboarding
 * chunk only (this module is imported by OnboardingPage alone), so
 * the customer first load never pays for it. An unknown city is not
 * an error — the wizard leaves district/province blank for manual
 * entry and never guesses.
 *
 * Rows are "City|District|Province". District = the district the city
 * sits in (for district-headquarter cities, itself). Province uses
 * the words owners write: "AJK", full "Khyber Pakhtunkhwa".
 */
const ROWS = [
  // AJK
  "Muzaffarabad|Muzaffarabad|AJK",
  "Mirpur|Mirpur|AJK",
  "Kotli|Kotli|AJK",
  "Rawalakot|Poonch|AJK",
  "Bhimber|Bhimber|AJK",
  "Bagh|Bagh|AJK",
  "Palandri|Sudhanoti|AJK",
  "Hajira|Poonch|AJK",
  "Athmuqam|Neelum|AJK",
  "Hattian Bala|Jhelum Valley|AJK",
  "Dadyal|Mirpur|AJK",
  "Chakswari|Mirpur|AJK",
  // Punjab
  "Lahore|Lahore|Punjab",
  "Faisalabad|Faisalabad|Punjab",
  "Rawalpindi|Rawalpindi|Punjab",
  "Gujranwala|Gujranwala|Punjab",
  "Multan|Multan|Punjab",
  "Bahawalpur|Bahawalpur|Punjab",
  "Sargodha|Sargodha|Punjab",
  "Sialkot|Sialkot|Punjab",
  "Sheikhupura|Sheikhupura|Punjab",
  "Rahim Yar Khan|Rahim Yar Khan|Punjab",
  "Jhang|Jhang|Punjab",
  "Dera Ghazi Khan|Dera Ghazi Khan|Punjab",
  "Gujrat|Gujrat|Punjab",
  "Sahiwal|Sahiwal|Punjab",
  "Wah Cantt|Rawalpindi|Punjab",
  "Kasur|Kasur|Punjab",
  "Okara|Okara|Punjab",
  "Chiniot|Chiniot|Punjab",
  "Kamoke|Gujranwala|Punjab",
  "Hafizabad|Hafizabad|Punjab",
  "Sadiqabad|Rahim Yar Khan|Punjab",
  "Burewala|Vehari|Punjab",
  "Khanewal|Khanewal|Punjab",
  "Muzaffargarh|Muzaffargarh|Punjab",
  "Mandi Bahauddin|Mandi Bahauddin|Punjab",
  "Jhelum|Jhelum|Punjab",
  "Khanpur|Rahim Yar Khan|Punjab",
  "Pakpattan|Pakpattan|Punjab",
  "Daska|Sialkot|Punjab",
  "Gojra|Toba Tek Singh|Punjab",
  "Muridke|Sheikhupura|Punjab",
  "Bahawalnagar|Bahawalnagar|Punjab",
  "Samundri|Faisalabad|Punjab",
  "Jaranwala|Faisalabad|Punjab",
  "Chishtian|Bahawalnagar|Punjab",
  "Attock|Attock|Punjab",
  "Vehari|Vehari|Punjab",
  "Chakwal|Chakwal|Punjab",
  "Gujar Khan|Rawalpindi|Punjab",
  "Taxila|Rawalpindi|Punjab",
  "Layyah|Layyah|Punjab",
  "Narowal|Narowal|Punjab",
  "Khushab|Khushab|Punjab",
  "Mianwali|Mianwali|Punjab",
  "Bhakkar|Bhakkar|Punjab",
  "Lodhran|Lodhran|Punjab",
  "Toba Tek Singh|Toba Tek Singh|Punjab",
  // Sindh
  "Karachi|Karachi|Sindh",
  "Hyderabad|Hyderabad|Sindh",
  "Sukkur|Sukkur|Sindh",
  "Larkana|Larkana|Sindh",
  "Nawabshah|Shaheed Benazirabad|Sindh",
  "Kotri|Jamshoro|Sindh",
  "Mirpur Khas|Mirpur Khas|Sindh",
  "Shikarpur|Shikarpur|Sindh",
  "Jacobabad|Jacobabad|Sindh",
  "Khairpur|Khairpur|Sindh",
  "Dadu|Dadu|Sindh",
  "Tando Allahyar|Tando Allahyar|Sindh",
  "Tando Adam|Sanghar|Sindh",
  "Sanghar|Sanghar|Sindh",
  "Badin|Badin|Sindh",
  "Thatta|Thatta|Sindh",
  "Ghotki|Ghotki|Sindh",
  // Khyber Pakhtunkhwa
  "Peshawar|Peshawar|Khyber Pakhtunkhwa",
  "Mardan|Mardan|Khyber Pakhtunkhwa",
  "Mingora|Swat|Khyber Pakhtunkhwa",
  "Kohat|Kohat|Khyber Pakhtunkhwa",
  "Dera Ismail Khan|Dera Ismail Khan|Khyber Pakhtunkhwa",
  "Abbottabad|Abbottabad|Khyber Pakhtunkhwa",
  "Nowshera|Nowshera|Khyber Pakhtunkhwa",
  "Swabi|Swabi|Khyber Pakhtunkhwa",
  "Charsadda|Charsadda|Khyber Pakhtunkhwa",
  "Mansehra|Mansehra|Khyber Pakhtunkhwa",
  "Bannu|Bannu|Khyber Pakhtunkhwa",
  "Haripur|Haripur|Khyber Pakhtunkhwa",
  // Balochistan
  "Quetta|Quetta|Balochistan",
  "Turbat|Kech|Balochistan",
  "Khuzdar|Khuzdar|Balochistan",
  "Hub|Hub|Balochistan",
  "Chaman|Qilla Abdullah|Balochistan",
  "Gwadar|Gwadar|Balochistan",
  "Sibi|Sibi|Balochistan",
  // Islamabad + Gilgit-Baltistan
  "Islamabad|Islamabad|Islamabad",
  "Gilgit|Gilgit|Gilgit-Baltistan",
  "Skardu|Skardu|Gilgit-Baltistan",
] as const;

export interface CityFact {
  city: string;
  district: string;
  province: string;
}

export const CITY_FACTS: CityFact[] = ROWS.map((row) => {
  const [city, district, province] = row.split("|");
  return { city: city!, district: district!, province: province! };
});

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Exact (case/space-insensitive) city match, or null when unknown.
 *  No fuzzy matching: a near-miss must never fill the wrong district. */
export function lookupCity(value: string): CityFact | null {
  const wanted = normalize(value);
  if (!wanted) return null;
  return CITY_FACTS.find((fact) => normalize(fact.city) === wanted) ?? null;
}

/** City names for the datalist, so typing suggests real spellings. */
export const CITY_NAMES: string[] = CITY_FACTS.map((fact) => fact.city).sort((a, b) =>
  a.localeCompare(b),
);
