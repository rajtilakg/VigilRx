"""Indian states / union territories and their districts (major towns), the one list the report
form offers and the server accepts, so places are spelt the same way in every report and the trend
charts never split one town into several spellings.

Districts are named after their main town, so a person picks the town they live in or the nearest
one. "Other" keeps a report usable when a place is missing, without letting free text in.
"""
from __future__ import annotations

import re
from functools import lru_cache

OTHER_TOWN = "Other"

# state -> districts / main towns (alphabetical inside each state)
INDIA_PLACES: dict[str, list[str]] = {
    "Andaman and Nicobar Islands": ["Nicobar", "North and Middle Andaman", "Port Blair", "South Andaman"],
    "Andhra Pradesh": [
        "Alluri Sitharama Raju", "Anakapalli", "Anantapur", "Annamayya", "Bapatla", "Chittoor", "East Godavari",
        "Eluru", "Guntur", "Kadapa", "Kakinada", "Konaseema", "Krishna", "Kurnool", "Machilipatnam", "Nandyal",
        "NTR", "Nellore", "Ongole", "Palnadu", "Parvathipuram Manyam", "Prakasam", "Puttaparthi", "Rajahmundry",
        "Srikakulam", "Sri Sathya Sai", "Tirupati", "Vijayawada", "Visakhapatnam", "Vizianagaram", "West Godavari",
    ],
    "Arunachal Pradesh": [
        "Anjaw", "Changlang", "Dibang Valley", "East Kameng", "East Siang", "Itanagar", "Kamle", "Kra Daadi",
        "Kurung Kumey", "Leparada", "Lohit", "Longding", "Lower Dibang Valley", "Lower Siang", "Lower Subansiri",
        "Namsai", "Pakke Kessang", "Papum Pare", "Shi Yomi", "Siang", "Tawang", "Tirap", "Upper Siang",
        "Upper Subansiri", "West Kameng", "West Siang",
    ],
    "Assam": [
        "Bajali", "Baksa", "Barpeta", "Biswanath", "Bongaigaon", "Cachar", "Charaideo", "Chirang", "Darrang",
        "Dhemaji", "Dhubri", "Dibrugarh", "Dima Hasao", "Goalpara", "Golaghat", "Guwahati", "Hailakandi", "Hojai",
        "Jorhat", "Kamrup", "Karbi Anglong", "Karimganj", "Kokrajhar", "Lakhimpur", "Majuli", "Morigaon", "Nagaon",
        "Nalbari", "Silchar", "Sivasagar", "Sonitpur", "South Salmara-Mankachar", "Tamulpur", "Tezpur", "Tinsukia",
        "Udalguri", "West Karbi Anglong",
    ],
    "Bihar": [
        "Araria", "Arrah", "Arwal", "Aurangabad (Bihar)", "Banka", "Begusarai", "Bhagalpur", "Bhojpur", "Bihar Sharif",
        "Buxar", "Darbhanga", "East Champaran", "Gaya", "Gopalganj", "Jamui", "Jehanabad", "Kaimur", "Katihar",
        "Khagaria", "Kishanganj", "Lakhisarai", "Madhepura", "Madhubani", "Motihari", "Munger", "Muzaffarpur",
        "Nalanda", "Nawada", "Patna", "Purnia", "Rohtas", "Saharsa", "Samastipur", "Saran", "Sasaram", "Sheikhpura",
        "Sheohar", "Sitamarhi", "Siwan", "Supaul", "Vaishali", "West Champaran",
    ],
    "Chandigarh": ["Chandigarh"],
    "Chhattisgarh": [
        "Balod", "Baloda Bazar", "Balrampur (Chhattisgarh)", "Bastar", "Bemetara", "Bhilai", "Bijapur",
        "Bilaspur (Chhattisgarh)", "Dantewada", "Dhamtari", "Durg", "Gariaband", "Gaurela-Pendra-Marwahi",
        "Jagdalpur", "Janjgir-Champa", "Jashpur", "Kabirdham", "Kanker", "Khairagarh", "Kondagaon", "Korba", "Korea",
        "Mahasamund", "Manendragarh", "Mohla-Manpur", "Mungeli", "Narayanpur", "Raigarh", "Raipur", "Rajnandgaon",
        "Sakti", "Sarangarh-Bilaigarh", "Sukma", "Surajpur", "Surguja",
    ],
    "Dadra and Nagar Haveli and Daman and Diu": ["Daman", "Diu", "Silvassa"],
    "Delhi": ["Delhi", "New Delhi"],
    "Goa": ["Mapusa", "Margao", "Panaji", "Vasco da Gama"],
    "Gujarat": [
        "Ahmedabad", "Amreli", "Anand", "Aravalli", "Banaskantha", "Bharuch", "Bhavnagar", "Botad", "Chhota Udaipur",
        "Dahod", "Dang", "Devbhoomi Dwarka", "Gandhinagar", "Gir Somnath", "Jamnagar", "Junagadh", "Kheda", "Kutch",
        "Mahisagar", "Mehsana", "Morbi", "Nadiad", "Narmada", "Navsari", "Panchmahal", "Patan", "Porbandar", "Rajkot",
        "Sabarkantha", "Surat", "Surendranagar", "Tapi", "Vadodara", "Valsad", "Vapi",
    ],
    "Haryana": [
        "Ambala", "Bhiwani", "Charkhi Dadri", "Faridabad", "Fatehabad", "Gurugram", "Hisar", "Jhajjar", "Jind",
        "Kaithal", "Karnal", "Kurukshetra", "Mahendragarh", "Nuh", "Palwal", "Panchkula", "Panipat", "Rewari",
        "Rohtak", "Sirsa", "Sonipat", "Yamunanagar",
    ],
    "Himachal Pradesh": [
        "Bilaspur (Himachal Pradesh)", "Chamba", "Dharamshala", "Hamirpur (Himachal Pradesh)", "Kangra", "Kinnaur",
        "Kullu", "Lahaul and Spiti", "Mandi", "Shimla", "Sirmaur", "Solan", "Una",
    ],
    "Jammu and Kashmir": [
        "Anantnag", "Bandipora", "Baramulla", "Budgam", "Doda", "Ganderbal", "Jammu", "Kathua", "Kishtwar", "Kulgam",
        "Kupwara", "Poonch", "Pulwama", "Rajouri", "Ramban", "Reasi", "Samba", "Shopian", "Srinagar", "Udhampur",
    ],
    "Jharkhand": [
        "Bokaro", "Chatra", "Deoghar", "Dhanbad", "Dumka", "East Singhbhum", "Garhwa", "Giridih", "Godda", "Gumla",
        "Hazaribagh", "Jamshedpur", "Jamtara", "Khunti", "Koderma", "Latehar", "Lohardaga", "Pakur", "Palamu",
        "Ramgarh", "Ranchi", "Sahibganj", "Seraikela Kharsawan", "Simdega", "West Singhbhum",
    ],
    "Karnataka": [
        "Bagalkot", "Ballari", "Belagavi", "Bengaluru", "Bengaluru Rural", "Bidar", "Chamarajanagar", "Chikkaballapur",
        "Chikkamagaluru", "Chitradurga", "Dakshina Kannada", "Davanagere", "Dharwad", "Gadag", "Hassan", "Haveri",
        "Hubballi", "Kalaburagi", "Kodagu", "Kolar", "Koppal", "Mandya", "Mangaluru", "Mysuru", "Raichur",
        "Ramanagara", "Shivamogga", "Tumakuru", "Udupi", "Uttara Kannada", "Vijayanagara", "Vijayapura", "Yadgir",
    ],
    "Kerala": [
        "Alappuzha", "Ernakulam", "Idukki", "Kannur", "Kasaragod", "Kochi", "Kollam", "Kottayam", "Kozhikode",
        "Malappuram", "Palakkad", "Pathanamthitta", "Thiruvananthapuram", "Thrissur", "Wayanad",
    ],
    "Ladakh": ["Kargil", "Leh"],
    "Lakshadweep": ["Kavaratti"],
    "Madhya Pradesh": [
        "Agar Malwa", "Alirajpur", "Anuppur", "Ashoknagar", "Balaghat", "Barwani", "Betul", "Bhind", "Bhopal",
        "Burhanpur", "Chhatarpur", "Chhindwara", "Damoh", "Datia", "Dewas", "Dhar", "Dindori", "Guna", "Gwalior",
        "Harda", "Indore", "Jabalpur", "Jhabua", "Katni", "Khandwa", "Khargone", "Maihar", "Mandla", "Mandsaur",
        "Mauganj", "Morena", "Narmadapuram", "Narsinghpur", "Neemuch", "Niwari", "Pandhurna", "Panna", "Raisen",
        "Rajgarh", "Ratlam", "Rewa", "Sagar", "Satna", "Sehore", "Seoni", "Shahdol", "Shajapur", "Sheopur",
        "Shivpuri", "Sidhi", "Singrauli", "Tikamgarh", "Ujjain", "Umaria", "Vidisha",
    ],
    "Maharashtra": [
        "Ahilyanagar", "Akola", "Amravati", "Beed", "Bhandara", "Buldhana", "Chandrapur", "Chhatrapati Sambhajinagar",
        "Dharashiv", "Dhule", "Gadchiroli", "Gondia", "Hingoli", "Jalgaon", "Jalna", "Kolhapur", "Latur", "Mumbai",
        "Nagpur", "Nanded", "Nandurbar", "Nashik", "Navi Mumbai", "Palghar", "Parbhani", "Pune", "Raigad",
        "Ratnagiri", "Sangli", "Satara", "Sindhudurg", "Solapur", "Thane", "Wardha", "Washim", "Yavatmal",
    ],
    "Manipur": [
        "Bishnupur", "Chandel", "Churachandpur", "Imphal East", "Imphal West", "Jiribam", "Kakching", "Kamjong",
        "Kangpokpi", "Noney", "Pherzawl", "Senapati", "Tamenglong", "Tengnoupal", "Thoubal", "Ukhrul",
    ],
    "Meghalaya": [
        "East Garo Hills", "East Jaintia Hills", "East Khasi Hills", "Eastern West Khasi Hills", "North Garo Hills",
        "Ri Bhoi", "Shillong", "South Garo Hills", "South West Garo Hills", "South West Khasi Hills", "Tura",
        "West Garo Hills", "West Jaintia Hills", "West Khasi Hills",
    ],
    "Mizoram": [
        "Aizawl", "Champhai", "Hnahthial", "Khawzawl", "Kolasib", "Lawngtlai", "Lunglei", "Mamit", "Saitual",
        "Serchhip", "Siaha",
    ],
    "Nagaland": [
        "Chumoukedima", "Dimapur", "Kiphire", "Kohima", "Longleng", "Mokokchung", "Mon", "Niuland", "Noklak",
        "Peren", "Phek", "Shamator", "Tseminyu", "Tuensang", "Wokha", "Zunheboto",
    ],
    "Odisha": [
        "Angul", "Balangir", "Balasore", "Bargarh", "Berhampur", "Bhadrak", "Bhubaneswar", "Boudh", "Cuttack",
        "Deogarh", "Dhenkanal", "Gajapati", "Ganjam", "Jagatsinghpur", "Jajpur", "Jharsuguda", "Kalahandi",
        "Kandhamal", "Kendrapara", "Kendujhar", "Khordha", "Koraput", "Malkangiri", "Mayurbhanj", "Nabarangpur",
        "Nayagarh", "Nuapada", "Puri", "Rayagada", "Rourkela", "Sambalpur", "Subarnapur", "Sundargarh",
    ],
    "Puducherry": ["Karaikal", "Mahe", "Puducherry", "Yanam"],
    "Punjab": [
        "Amritsar", "Barnala", "Bathinda", "Faridkot", "Fatehgarh Sahib", "Fazilka", "Ferozepur", "Gurdaspur",
        "Hoshiarpur", "Jalandhar", "Kapurthala", "Ludhiana", "Malerkotla", "Mansa", "Moga", "Mohali", "Pathankot",
        "Patiala", "Rupnagar", "Sangrur", "Shaheed Bhagat Singh Nagar", "Sri Muktsar Sahib", "Tarn Taran",
    ],
    "Rajasthan": [
        "Ajmer", "Alwar", "Balotra", "Banswara", "Baran", "Barmer", "Beawar", "Bharatpur", "Bhilwara", "Bikaner",
        "Bundi", "Chittorgarh", "Churu", "Dausa", "Deeg", "Dholpur", "Didwana-Kuchaman", "Dungarpur", "Hanumangarh",
        "Jaipur", "Jaisalmer", "Jalore", "Jhalawar", "Jhunjhunu", "Jodhpur", "Karauli", "Khairthal-Tijara", "Kota",
        "Kotputli-Behror", "Nagaur", "Pali", "Phalodi", "Pratapgarh (Rajasthan)", "Rajsamand", "Salumbar",
        "Sawai Madhopur", "Sikar", "Sirohi", "Sri Ganganagar", "Tonk", "Udaipur",
    ],
    "Sikkim": ["Gangtok", "Gyalshing", "Mangan", "Namchi", "Pakyong", "Soreng"],
    "Tamil Nadu": [
        "Ariyalur", "Chengalpattu", "Chennai", "Coimbatore", "Cuddalore", "Dharmapuri", "Dindigul", "Erode",
        "Kallakurichi", "Kancheepuram", "Kanyakumari", "Karur", "Krishnagiri", "Madurai", "Mayiladuthurai",
        "Nagapattinam", "Namakkal", "Nilgiris", "Perambalur", "Pudukkottai", "Ramanathapuram", "Ranipet", "Salem",
        "Sivaganga", "Tenkasi", "Thanjavur", "Theni", "Thoothukudi", "Tiruchirappalli", "Tirunelveli", "Tirupathur",
        "Tiruppur", "Tiruvallur", "Tiruvannamalai", "Tiruvarur", "Vellore", "Viluppuram", "Virudhunagar",
    ],
    "Telangana": [
        "Adilabad", "Bhadradri Kothagudem", "Hanumakonda", "Hyderabad", "Jagtial", "Jangaon", "Jayashankar Bhupalpally",
        "Jogulamba Gadwal", "Kamareddy", "Karimnagar", "Khammam", "Kumuram Bheem Asifabad", "Mahabubabad",
        "Mahabubnagar", "Mancherial", "Medak", "Medchal-Malkajgiri", "Mulugu", "Nagarkurnool", "Nalgonda",
        "Narayanpet", "Nirmal", "Nizamabad", "Peddapalli", "Rajanna Sircilla", "Rangareddy", "Sangareddy",
        "Secunderabad", "Siddipet", "Suryapet", "Vikarabad", "Wanaparthy", "Warangal", "Yadadri Bhuvanagiri",
    ],
    "Tripura": [
        "Agartala", "Dhalai", "Gomati", "Khowai", "North Tripura", "Sepahijala", "South Tripura", "Unakoti",
        "West Tripura",
    ],
    "Uttar Pradesh": [
        "Agra", "Aligarh", "Ambedkar Nagar", "Amethi", "Amroha", "Auraiya", "Ayodhya", "Azamgarh", "Baghpat",
        "Bahraich", "Ballia", "Balrampur (Uttar Pradesh)", "Banda", "Barabanki", "Bareilly", "Basti", "Bhadohi",
        "Bijnor", "Budaun", "Bulandshahr", "Chandauli", "Chitrakoot", "Deoria", "Etah", "Etawah", "Farrukhabad",
        "Fatehpur", "Firozabad", "Ghaziabad", "Ghazipur", "Gonda", "Gorakhpur", "Greater Noida",
        "Hamirpur (Uttar Pradesh)", "Hapur", "Hardoi", "Hathras", "Jalaun", "Jaunpur", "Jhansi", "Kannauj",
        "Kanpur", "Kanpur Dehat", "Kasganj", "Kaushambi", "Kushinagar", "Lakhimpur Kheri", "Lalitpur", "Lucknow",
        "Maharajganj", "Mahoba", "Mainpuri", "Mathura", "Mau", "Meerut", "Mirzapur", "Moradabad", "Muzaffarnagar",
        "Noida", "Pilibhit", "Pratapgarh (Uttar Pradesh)", "Prayagraj", "Raebareli", "Rampur", "Saharanpur",
        "Sambhal", "Sant Kabir Nagar", "Shahjahanpur", "Shamli", "Shravasti", "Siddharthnagar", "Sitapur",
        "Sonbhadra", "Sultanpur", "Unnao", "Varanasi",
    ],
    "Uttarakhand": [
        "Almora", "Bageshwar", "Chamoli", "Champawat", "Dehradun", "Haldwani", "Haridwar", "Nainital", "Pauri Garhwal",
        "Pithoragarh", "Rishikesh", "Roorkee", "Rudraprayag", "Tehri Garhwal", "Udham Singh Nagar", "Uttarkashi",
    ],
    "West Bengal": [
        "Alipurduar", "Asansol", "Bankura", "Birbhum", "Cooch Behar", "Dakshin Dinajpur", "Darjeeling", "Durgapur",
        "Hooghly", "Howrah", "Jalpaiguri", "Jhargram", "Kalimpong", "Kolkata", "Malda", "Murshidabad", "Nadia",
        "North 24 Parganas", "Paschim Bardhaman", "Paschim Medinipur", "Purba Bardhaman", "Purba Medinipur",
        "Purulia", "Siliguri", "South 24 Parganas", "Uttar Dinajpur",
    ],
}

# Old names, English spellings and common short forms people use -> the name in the list.
TOWN_ALIASES: dict[str, str] = {
    "bangalore": "Bengaluru", "bengaluru urban": "Bengaluru", "bombay": "Mumbai", "mumbai city": "Mumbai",
    "mumbai suburban": "Mumbai", "calcutta": "Kolkata", "madras": "Chennai", "gurgaon": "Gurugram",
    "allahabad": "Prayagraj", "faizabad": "Ayodhya", "mysore": "Mysuru", "mangalore": "Mangaluru",
    "belgaum": "Belagavi", "hubli": "Hubballi", "hubli-dharwad": "Hubballi", "gulbarga": "Kalaburagi",
    "shimoga": "Shivamogga", "tumkur": "Tumakuru", "bellary": "Ballari",
    "trivandrum": "Thiruvananthapuram", "cochin": "Kochi", "calicut": "Kozhikode", "trichur": "Thrissur",
    "quilon": "Kollam", "alleppey": "Alappuzha", "trichy": "Tiruchirappalli", "tuticorin": "Thoothukudi",
    "pondicherry": "Puducherry", "ooty": "Nilgiris", "vizag": "Visakhapatnam", "waltair": "Visakhapatnam",
    "baroda": "Vadodara", "poona": "Pune", "aurangabad": "Chhatrapati Sambhajinagar",
    "sambhajinagar": "Chhatrapati Sambhajinagar", "ahmednagar": "Ahilyanagar", "osmanabad": "Dharashiv",
    "bhubaneshwar": "Bhubaneswar", "gauhati": "Guwahati", "kamrup metropolitan": "Guwahati",
    "simla": "Shimla", "benares": "Varanasi", "banaras": "Varanasi", "kashi": "Varanasi", "cawnpore": "Kanpur",
    "kanpur nagar": "Kanpur", "gautam buddha nagar": "Noida", "hoshangabad": "Narmadapuram",
    "delhi ncr": "Delhi", "ncr": "Delhi", "sas nagar": "Mohali", "sahibzada ajit singh nagar": "Mohali",
    "nawanshahr": "Shaheed Bhagat Singh Nagar", "ropar": "Rupnagar", "panjim": "Panaji", "madgaon": "Margao",
    "vasco": "Vasco da Gama", "cyberabad": "Rangareddy", "warangal urban": "Hanumakonda",
    "tata nagar": "Jamshedpur", "tatanagar": "Jamshedpur", "dharamsala": "Dharamshala",
    "burdwan": "Purba Bardhaman", "bardhaman": "Purba Bardhaman", "midnapore": "Paschim Medinipur",
    "prayag": "Prayagraj", "kolkatta": "Kolkata", "banglore": "Bengaluru", "bengalore": "Bengaluru",
    "hydrabad": "Hyderabad", "luknow": "Lucknow", "lakhnau": "Lucknow", "dilli": "Delhi",
}

STATE_ALIASES: dict[str, str] = {
    "orissa": "Odisha", "pondicherry": "Puducherry", "uttaranchal": "Uttarakhand", "nct of delhi": "Delhi",
    "new delhi": "Delhi", "delhi ncr": "Delhi", "dilli": "Delhi", "j&k": "Jammu and Kashmir",
    "jammu & kashmir": "Jammu and Kashmir", "kashmir": "Jammu and Kashmir", "up": "Uttar Pradesh",
    "u.p.": "Uttar Pradesh", "mp": "Madhya Pradesh", "m.p.": "Madhya Pradesh", "ap": "Andhra Pradesh",
    "tn": "Tamil Nadu", "wb": "West Bengal", "hp": "Himachal Pradesh", "uk": "Uttarakhand",
    "andaman": "Andaman and Nicobar Islands", "andaman & nicobar": "Andaman and Nicobar Islands",
    "andaman & nicobar islands": "Andaman and Nicobar Islands",
    "daman and diu": "Dadra and Nagar Haveli and Daman and Diu",
    "dadra and nagar haveli": "Dadra and Nagar Haveli and Daman and Diu",
}


def _key(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9&().\- ]", " ", (text or "").lower())).strip()


@lru_cache(maxsize=1)
def _indexes() -> tuple[dict[str, str], dict[str, list[tuple[str, str]]]]:
    states = {_key(s): s for s in INDIA_PLACES}
    towns: dict[str, list[tuple[str, str]]] = {}
    for state, names in INDIA_PLACES.items():
        for name in names:
            # "Aurangabad (Bihar)" is also found as plain "Aurangabad"
            for k in {_key(name), _key(re.sub(r"\s*\(.*\)$", "", name))}:
                towns.setdefault(k, []).append((name, state))
    return states, towns


def canonical_state(text: str | None) -> str | None:
    k = _key(text or "")
    if not k:
        return None
    states, _ = _indexes()
    if k in states:
        return states[k]
    alias = STATE_ALIASES.get(k)
    return alias if alias in INDIA_PLACES else None


def canonical_place(city: str | None, state: str | None) -> tuple[str | None, str | None]:
    """Map what was typed or heard ("bangalore", "Bombay", "Lucknow" + "UP") onto the list.

    Returns (town, state). The town is None when it is not on the list for that state; the state is
    filled in from the town when only one state has a town of that name.
    """
    st = canonical_state(state)
    k = _key(city or "")
    if not k:
        return None, st
    if k == _key(OTHER_TOWN):
        return (OTHER_TOWN if st else None), st
    _, towns = _indexes()
    candidates = list(towns.get(k, []))
    alias = TOWN_ALIASES.get(k)
    if alias:
        candidates += [c for c in towns.get(_key(alias), []) if c not in candidates]
    if not candidates:
        return None, st
    if st:
        for name, s in candidates:
            if s == st:
                return name, st
        return None, st
    if len(candidates) == 1:
        return candidates[0]
    if alias:  # "Aurangabad" alone most often means the Maharashtra city
        return next((c for c in candidates if c[0] == alias), (None, None))
    return None, None


def places_payload() -> dict:
    return {"states": [{"name": s, "towns": towns} for s, towns in INDIA_PLACES.items()], "other": OTHER_TOWN}


# Town names that are also everyday Hindi/English words or first names.
_COMMON_WORDS = {
    "gaya", "puri", "mandi", "sagar", "pali", "dhar", "banda", "sidhi", "anand", "hassan", "nadia", "korea",
    "senapati", "panna", "dang", "durg", "guna", "beed", "mahe", "mansa", "gomati", "samba", "jind", "moga",
    "tura", "leh", "mau", "una", "kota", "rewa", "datia", "harda", "dewas", "satna", "salem", "erode", "theni",
    "aizawl", "phek", "noney", "diu", "daman", "baran", "bundi", "deeg", "sikar", "tonk", "jalna", "akola",
    "latur", "pune", "mandya", "kolar", "bidar", "gadag", "udupi", "palghar", "raigad", "thane", "sangli",
}
_CUE_BEFORE = re.compile(r"\b(?:in|from|at|near|of|live|living|stay|staying|city|town|district)\s*,?\s*$")
_CUE_AFTER = re.compile(r"\s*(?:se|mein|me|mai|ka|ki|ke|,|city|district|town)\b|\s*,")


@lru_cache(maxsize=1)
def _place_pattern() -> re.Pattern:
    _, towns = _indexes()
    names = set(towns) | set(TOWN_ALIASES)
    names |= {_key(s) for s in INDIA_PLACES} | set(STATE_ALIASES)
    names = {n for n in names if len(n) >= 4}  # skip "up", "mp", "mon" style short words
    return re.compile(r"\b(" + "|".join(sorted((re.escape(n) for n in names), key=len, reverse=True)) + r")\b")


def find_place_in_text(text: str) -> tuple[str | None, str | None]:
    """Town and state named in free text ("I live in Bangalore"), for the offline reader."""
    low = _key(text or "")
    town, state = None, None
    for m in _place_pattern().finditer(low):
        w = m.group(1)
        if w in _COMMON_WORDS and not (
            _CUE_BEFORE.search(low[max(0, m.start() - 12) : m.start()]) or _CUE_AFTER.match(low[m.end() : m.end() + 12])
        ):
            continue  # "main gaya tha" (I went), "puri sabzi": only a place after "in"/"from" or before "se"/"mein"
        st = canonical_state(w)
        if st and not state:
            state = st
            continue
        if not town:
            t, s = canonical_place(w, None)
            if t:
                town, state = t, state or s
    if state and not town:  # "Pune, Maharashtra": a common-word town is fine when its own state is named
        for m in _place_pattern().finditer(low):
            t = canonical_place(m.group(1), state)[0]
            if t:
                town = t
                break
    if town and state:
        town = canonical_place(town, state)[0]
    return (town, state) if town or state else (None, None)
