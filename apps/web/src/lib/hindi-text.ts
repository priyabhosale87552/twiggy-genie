const hindiPhrases: ReadonlyArray<readonly [string, string]> = [
  ["छोले भटूरे", "chole bhature"], ["छोले भठूरे", "chole bhature"], ["छोले भटूरे", "chole bhature"],
  ["पनीर टिक्का सलाद", "paneer tikka salad"], ["कड़ाही पनीर", "kadai paneer"], ["कढ़ाई पनीर", "kadai paneer"],
  ["हैदराबादी चिकन बिरयानी", "hyderabadi chicken biryani"], ["चेट्टीनाड चिकन", "chettinad chicken"],
  ["चिकन काठी रोल", "chicken kathi roll"], ["ग्रिल्ड चिकन बाउल", "grilled chicken bowl"],
  ["मिक्स वेज नूडल्स", "veg hakka noodles"], ["वेज हक्का नूडल्स", "veg hakka noodles"],
  ["वेज मंचूरियन", "veg manchurian"], ["वेज दम बिरयानी", "veg dum biryani"],
  ["पनीर बटर मसाला", "paneer butter masala"], ["मसाला डोसा", "masala dosa"], ["मैसूर मसाला डोसा", "mysore masala dosa"],
  ["वेज थाली कोस्टल", "veg thali coastal"], ["तटीय वेज थाली", "veg thali coastal"],
  ["दाल मखनी", "dal makhani"], ["गुलाब जामुन", "gulab jamun"], ["रसमलाई", "rasmalai"],
  ["चॉकलेट ब्राउनी", "chocolate brownie"], ["फ्रूट कस्टर्ड", "fruit custard"], ["पीनट चिक्की", "peanut chikki"],
  ["बटर चिकन", "butter chicken"], ["चिली पनीर", "chilli paneer"], ["चिली पनीर", "chilli paneer"],
  ["एग बिरयानी", "egg biryani"], ["पनीर बिरयानी", "paneer biryani"], ["मटन बिरयानी", "mutton biryani"], ["चिकन बिरयानी", "chicken biryani"], ["बिरयानी", "biryani"],
  ["पानी पूरी", "pani puri"], ["पाव भाजी", "pav bhaji"], ["वड़ा पाव", "vada pav"], ["मेदू वड़ा", "medu vada"], ["इडली सांभर", "idli sambar"],
  ["आलू पराठा", "aloo paratha"], ["भेल पूरी", "bhel puri"], ["दाबेली", "dabeli"], ["जीरा चावल", "jeera rice"], ["नींबू चावल", "lemon rice"],
  ["अंडा फ्राइड राइस", "egg fried rice"], ["शेज़वान फ्राइड राइस", "schezwan fried rice"], ["रवा उपमा", "rava upma"], ["मिलेट खिचड़ी", "millet khichdi"], ["स्प्राउट्स चाट", "sprouts chaat"], ["वेज थाली", "veg thali"], ["क्विनोआ सलाद", "quinoa salad"],
  ["कुंग पाओ चिकन", "kung pao chicken"], ["फिश फ्राई", "fish fry"], ["क्रैब मसाला", "crab masala"], ["प्रॉन करी", "prawn curry"], ["रोगन जोश", "rogan josh"], ["चिकन टिक्का", "chicken tikka"],
  ["कड़ाही", "kadai"], ["कढ़ाई", "kadai"], ["पनीर", "paneer"], ["दोसा", "dosa"], ["डोसा", "dosa"], ["इडली", "idli"], ["वड़ा", "vada"],
  ["स्पेशल", "special"], ["रेगुलर", "regular"], ["लार्ज", "large"], ["कॉम्बो", "combo"],
  ["ऑर्डर करो", "order"], ["कर दो", "kar do"], ["चाहिए", "chahiye"], ["नहीं", "nahi"], ["मत", "mat"], ["रुको", "ruko"], ["रद्द", "cancel"], ["बाद में", "baad mein"],
  ["मसालेदार", "spicy"], ["तीखा", "teekha"], ["शाकाहारी", "veg"], ["वेज", "veg"], ["जैन", "jain"], ["मीठा", "sweet"], ["मिठाई", "dessert"],
  ["से कम", "se kam"], ["के अंदर", "ke andar"], ["तक", "tak"],
  ["मूंगफली", "peanut"], ["डेयरी", "dairy"], ["दूध", "dairy"], ["अंडा", "egg"], ["अंडे", "egg"], ["काजू", "tree nut"], ["बादाम", "tree nut"], ["ग्लूटेन", "gluten"], ["सोया", "soy"], ["झींगा", "shellfish"],
  ["एक", "ek"], ["दो", "do"], ["तीन", "teen"], ["चार", "char"], ["पाँच", "paanch"], ["पांच", "paanch"], ["हाँ", "haan"], ["हां", "haan"],
];

export function isDevanagariText(text: string): boolean {
  return /[\u0900-\u097f]/u.test(text);
}

export function normalizeHindiText(text: string): string {
  let result = text;
  for (const [source, replacement] of [...hindiPhrases].sort((a, b) => b[0].length - a[0].length)) {
    result = result.replaceAll(source, ` ${replacement} `);
  }
  return result.replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x0966))
    .toLocaleLowerCase().replace(/\s+/g, " ").trim();
}
