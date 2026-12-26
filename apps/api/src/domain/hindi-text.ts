const phrases: ReadonlyArray<readonly [string, string]> = [
  ["छोले भटूरे", "chole bhature"], ["छोले भठूरे", "chole bhature"], ["पनीर टिक्का सलाद", "paneer tikka salad"],
  ["कड़ाही पनीर", "kadai paneer"], ["कढ़ाई पनीर", "kadai paneer"], ["दाल मखनी", "dal makhani"], ["गुलाब जामुन", "gulab jamun"], ["रसमलाई", "rasmalai"],
  ["मसाला डोसा", "masala dosa"], ["मैसूर मसाला डोसा", "mysore masala dosa"], ["पानी पूरी", "pani puri"], ["पाव भाजी", "pav bhaji"], ["वड़ा पाव", "vada pav"],
  ["पीनट चिक्की", "peanut chikki"], ["पनीर बिरयानी", "paneer biryani"], ["चिकन बिरयानी", "chicken biryani"], ["वेज दम बिरयानी", "veg dum biryani"], ["बिरयानी", "biryani"],
  ["आलू पराठा", "aloo paratha"], ["भेल पूरी", "bhel puri"], ["बटर चिकन", "butter chicken"], ["चेट्टीनाड चिकन", "chettinad chicken"], ["चिकन काठी रोल", "chicken kathi roll"], ["चिली पनीर", "chilli paneer"], ["क्रैब मसाला", "crab masala"], ["दाबेली", "dabeli"], ["एग बिरयानी", "egg biryani"], ["एग फ्राइड राइस", "egg fried rice"], ["फिश फ्राई", "fish fry"], ["फ्रूट कस्टर्ड", "fruit custard"], ["ग्रिल्ड चिकन बाउल", "grilled chicken bowl"], ["हैदराबादी चिकन बिरयानी", "hyderabadi chicken biryani"], ["इडली सांभर", "idli sambar"], ["जीरा चावल", "jeera rice"], ["कुंग पाओ चिकन", "kung pao chicken"], ["नींबू चावल", "lemon rice"], ["मटन बिरयानी", "mutton biryani"], ["मैदा उपमा", "rava upma"], ["मेदू वड़ा", "medu vada"], ["मिलेट खिचड़ी", "millet khichdi"], ["रोगन जोश", "rogan josh"], ["शेज़वान फ्राइड राइस", "schezwan fried rice"], ["स्प्राउट्स चाट", "sprouts chaat"], ["क्विनोआ सलाद", "quinoa salad"], ["प्रॉन करी", "prawn curry"], ["रवा उपमा", "rava upma"], ["वेज हक्का नूडल्स", "veg hakka noodles"], ["वेज मंचूरियन", "veg manchurian"], ["वेज थाली", "veg thali"],
  ["चॉकलेट ब्राउनी", "chocolate brownie"], ["पनीर बटर मसाला", "paneer butter masala"], ["वेज थाली कोस्टल", "veg thali coastal"], ["तटीय वेज थाली", "veg thali coastal"],
  ["स्पेशल", "special"], ["रेगुलर", "regular"], ["लार्ज", "large"], ["कॉम्बो", "combo"], ["कड़ाही", "kadai"], ["कढ़ाई", "kadai"], ["पनीर", "paneer"], ["दोसा", "dosa"], ["डोसा", "dosa"], ["इडली", "idli"], ["वड़ा", "vada"],
  ["चाहिए", "chahiye"], ["ऑर्डर करो", "order"], ["मूंगफली", "peanut"], ["गुलाब जामुन", "gulab jamun"], ["हाँ", "haan"], ["हां", "haan"],
  ["दूध", "dairy"], ["डेयरी", "dairy"], ["अंडे", "egg"], ["अंडा", "egg"], ["काजू", "tree nut"], ["बादाम", "tree nut"], ["ग्लूटेन", "gluten"], ["सोया", "soy"], ["झींगा", "shellfish"],
  ["से कम", "se kam"], ["के अंदर", "ke andar"], ["तक", "tak"], ["मसालेदार", "spicy"],
  ["मीठा", "sweet"], ["मिठाई", "dessert"],
];
export function normalizeHindiText(text: string): string {
  let result = text;
  for (const [source, replacement] of [...phrases].sort((a, b) => b[0].length - a[0].length)) result = result.replaceAll(source, ` ${replacement} `);
  return result.replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x0966)).toLocaleLowerCase().replace(/\s+/g, " ").trim();
}
