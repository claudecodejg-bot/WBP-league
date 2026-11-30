// Auto-generated — edit captions here if needed
//
// NOTE: the gallery grid loads small copies from photos/thumbs/** (the
// lightbox uses the original). After adding new photos, regenerate thumbs:
//   find photos -type f \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' \) ! -path 'photos/thumbs/*' | while read f; do
//     out="photos/thumbs/${f#photos/}"; mkdir -p "$(dirname "$out")"
//     [ -f "$out" ] || sips -Z 640 -s format jpeg -s formatOptions 72 "$f" --out "$out" >/dev/null
//   done
// (A missing thumb just falls back to the full-size image.)
export const PHOTO_CATEGORIES = [
  {
    id: 'champion-award',
    label: 'Championship Award',
    open: true,
    photos: [
      // 2026
      { file: 'photos/25-26/20260330-wbp-champs-2.jpg', caption: '2026 Dolan Napolitano WBP Champs' },
      { file: 'photos/25-26/20260330-awards-10.jpg', caption: '2026 Dolan Napolitano Champs with Awards' },
      { file: 'photos/25-26/20260330-champs-at-play-1.jpg', caption: '2026 Champs at Play' },
      { file: 'photos/25-26/20260330-finalists.jpg', caption: '2026 Championship Finalists' },
      // 2023
      { file: 'photos/champion-award/20230330-220115.jpg', caption: '2023 Champs Jonson Baum Rayhill Romano' },
      { file: 'photos/champion-award/20230330-221532.jpg', caption: '2023 Jonson Baum Champs' },
      // 2022
      { file: 'photos/champion-award/img-20220322-napolitano-rayhill-champs-2.jpg', caption: '2022 Napolitano Rayhill Champs' },
      { file: 'photos/champion-award/img-20220322-napolitano-rayhill-champs.jpg', caption: '2022 Napolitano Rayhill Champs' },
      // 2021
      { file: 'photos/champion-award/20210329-ridder-dacunto-paddle-champs.jpg', caption: '2021 Ridder Dacunto Paddle Champs' },
      // 2019
      { file: 'photos/champion-award/20190318-champs-and-runnerup.jpg', caption: '2019 Champs Rockamn Adam and Runnerups Jonson Smith' },
      { file: 'photos/champion-award/20190318-rockman-adams-champs.jpg', caption: '2019 Rockman Adams Champs' },
    ],
  },
  {
    id: 'wbp-awards',
    label: 'WBP Awards',
    open: true,
    // Photos from 2025+ shown by default; older ones collapsed
    collapseOlderThan: 2025,
    photos: [
      // 2026
      { file: 'photos/25-26/20260330-award-1.jpg', caption: '2026 WBP Award Trophies' },
      { file: 'photos/25-26/20260330-award-2.jpg', caption: '2026 Thor Viking Championship Hammer' },
      { file: 'photos/25-26/20260330-awards-1.jpg', caption: '2026 Award Presentation' },
      { file: 'photos/25-26/20260330-awards-2.jpg', caption: '2026 Award Presentation' },
      { file: 'photos/25-26/20260330-awards-4.jpg', caption: '2026 Thor Viking Award Presentation' },
      { file: 'photos/25-26/20260330-awards-5.jpg', caption: '2026 Thor Viking Award' },
      { file: 'photos/25-26/20260330-awards-6.jpg', caption: '2026 Best Homie Ever Award' },
      { file: 'photos/25-26/20260330-awards-7.jpg', caption: '2026 Award Presentation' },
      { file: 'photos/25-26/20260330-awards-8.jpg', caption: '2026 Award Presentation' },
      { file: 'photos/25-26/20260330-awards-9.jpg', caption: '2026 Commish' },
      { file: 'photos/25-26/20260330-awards-11.jpg', caption: '2026 Thor Viking Award' },
      { file: 'photos/25-26/20260330-awards-12.jpg', caption: '2026 Award Winner' },
      // 2023
      { file: 'photos/wbp-awards/2023-b-smith-ufo-award.jpg', caption: '2023 B Smith Ufo Award' },
      { file: 'photos/wbp-awards/2023-ccd-group-photo.jpg', caption: '2023 CCD Group Photo' },
      { file: 'photos/wbp-awards/2023-michael-dolan-regular-season-champ.jpg', caption: '2023 Michael Dolan Regular Season Champ' },
      { file: 'photos/wbp-awards/2023-myles-ridder-homie-award.jpg', caption: '2023 Myles Ridder Homie Award' },
      // 2022
      { file: 'photos/champion-award/img-20220322-rayhill-rookie-award.jpg', caption: '2022 Rayhill Rookie Award' },
      { file: 'photos/wbp-awards/20220322-paddle-shark-award.jpg', caption: '2022 Paddle Shark Award' },
      { file: 'photos/wbp-awards/img-20220322-dolan-paddle-shark.jpg', caption: '2022 Dolan Paddle Shark' },
      { file: 'photos/wbp-awards/img-20220322-mcgurren-paddle-homie.jpg', caption: '2022 Mcgurren Paddle Homie' },
      // 2021
      { file: 'photos/wbp-awards/20210329-grills-top-dog.jpg', caption: '2021 Grills Top Dog' },
      { file: 'photos/wbp-awards/20210329-jonson-paddle-h-and-grills-commish.jpg', caption: '2021 Jonson Paddle H and Grills Commish' },
      { file: 'photos/wbp-awards/20210329-rockman-dacunto-unicorn-award.jpg', caption: '2021 Rockman Dacunto Unicorn Award' },
      // 2020
      { file: 'photos/wbp-awards/img-1539.jpg', caption: '2020 Cage Match Winners' },
      // 2019
      { file: 'photos/wbp-awards/20190318-215932.jpg', caption: '2019 McGurren Jonson Paddle H' },
      { file: 'photos/wbp-awards/20190318-215955.jpg', caption: '2019 Luck Rookie Award' },
      { file: 'photos/wbp-awards/20190318-220031.jpg', caption: '2019 Dolan Top Dog with Commish' },
      { file: 'photos/wbp-awards/image1.jpeg', caption: '2019 Dolan Trophy Case' },
      // 2016
      { file: 'photos/wbp-awards/20160322-222234.jpg', caption: '2016 Ridder Coomaraswamy Paddle H and Jonson Top Dog' },
      // 2014
      { file: 'photos/wbp-awards/image004.jpg', caption: '2014 Kelsey Rookie Award' },
      { file: 'photos/wbp-awards/image008.jpg', caption: '2014 Kelsey Rookie Award' },
      { file: 'photos/wbp-awards/image012.jpg', caption: '2014 B Smith Top Dog' },
      { file: 'photos/wbp-awards/image020.jpg', caption: '2014 Top Dog Award' },
      { file: 'photos/wbp-awards/image022.jpg', caption: '2014 T Richards Paddle H Award & Jonson' },
      { file: 'photos/wbp-awards/image024.jpg', caption: '2014 Paddle H Awards' },
      { file: 'photos/wbp-awards/image032.jpg', caption: '2014 Award Recipients' },
      // 2013
      { file: 'photos/wbp-awards/image035.jpg', caption: '2013 B Smith Top Dog' },
      { file: 'photos/wbp-awards/image048.jpg', caption: '2013 Brown Paddle HOG Award' },
      // 2012
      { file: 'photos/wbp-awards/image034.jpg', caption: '2012 Ramsey Preying Mantis Award' },
      { file: 'photos/wbp-awards/image036.jpg', caption: '2012 Coomaraswamy Rookie Award' },
      { file: 'photos/wbp-awards/image037.jpg', caption: '2012 Rookie Award' },
      { file: 'photos/wbp-awards/image046.jpg', caption: '2012 T Richards Paddle H' },
      { file: 'photos/wbp-awards/image047.jpg', caption: '2012 Paddle H Award' },
      // 2010
      { file: 'photos/wbp-awards/image033.jpg', caption: '2010 Lynch Paddle Shark Award' },
      { file: 'photos/wbp-awards/image045.jpg', caption: '2010 T Richards Paddle H and Krantz Undertaker Back from the Dead Award' },
    ],
  },
  {
    id: 'cage-match',
    label: 'Monday Sunday Cage Match',
    open: true,
    photos: [
      { file: 'photos/cage-match/2014-sunday-cage-match-runner-ups.jpg', caption: '2014 Sunday Cage Match Runner Ups' },
      { file: 'photos/cage-match/2014-wbp-cage-match-champs.jpg', caption: '2014 WBP Cage Match Champs' },
      { file: 'photos/cage-match/2016-sunday-cage-match-champs.jpg', caption: '2016 Sunday Cage Match Champs' },
      { file: 'photos/cage-match/2016-wbp-cage-match-runner-ups.jpg', caption: '2016 WBP Cage Match Runner Ups' },
      { file: 'photos/cage-match/2017-sunday-cage-match-runner-ups.jpg', caption: '2017 Sunday Cage Match Runner Ups' },
      { file: 'photos/cage-match/2017-wbp-cage-match-champs.jpg', caption: '2017 WBP Cage Match Champs' },
    ],
  },
  {
    id: '25-26',
    label: '2025–26 Season',
    open: false,
    photos: [
      // January outing — the rest of this season's photos are championship
      // night, 30 March. Day of the month unknown, hence the YYYYMM name.
      { file: 'photos/25-26/202601-rikos-outing.jpg', caption: "2026 January Outing at Riko's" },
      { file: 'photos/25-26/20260330-group-photo-1.jpg', caption: '2026 WBP Group Photo' },
      { file: 'photos/25-26/screenshot_20260331_143918_google.jpg', caption: '2026 WBP Group Photo' },
      { file: 'photos/25-26/20260330-wbp-rainbow.jpg', caption: '2026 WBP Rainbow' },
      { file: 'photos/25-26/20260330-award-1.jpg', caption: '2026 WBP Award Trophies' },
      { file: 'photos/25-26/20260330-award-2.jpg', caption: '2026 Thor Viking Championship Hammer' },
      { file: 'photos/25-26/20260330-awards-1.jpg', caption: '2026 Award Presentation' },
      { file: 'photos/25-26/20260330-awards-2.jpg', caption: '2026 Award Presentation' },
      { file: 'photos/25-26/20260330-awards-4.jpg', caption: '2026 Thor Viking Award Presentation' },
      { file: 'photos/25-26/20260330-awards-5.jpg', caption: '2026 Thor Viking Award' },
      { file: 'photos/25-26/20260330-awards-6.jpg', caption: '2026 Best Homie Ever Award' },
      { file: 'photos/25-26/20260330-awards-7.jpg', caption: '2026 Award Presentation' },
      { file: 'photos/25-26/20260330-awards-8.jpg', caption: '2026 Award Presentation' },
      { file: 'photos/25-26/20260330-awards-9.jpg', caption: '2026 Commish' },
      { file: 'photos/25-26/20260330-awards-11.jpg', caption: '2026 Thor Viking Award' },
      { file: 'photos/25-26/20260330-awards-12.jpg', caption: '2026 Award Winner' },
    ],
  },
  {
    id: '22-23',
    label: '2022–23 Season',
    open: false,
    photos: [
      { file: 'photos/22-23/20230330-220114.jpg', caption: '' },
      { file: 'photos/22-23/20230330-220610.jpg', caption: '' },
      { file: 'photos/22-23/20230330-221416.jpg', caption: '' },
      { file: 'photos/22-23/20230330-221444.jpg', caption: '' },
      { file: 'photos/22-23/20230330-221532.jpg', caption: '' },
      { file: 'photos/22-23/20230331-071031.jpg', caption: '' },
      { file: 'photos/22-23/image.jpg', caption: '' },
      { file: 'photos/22-23/media-1680229519219-mar-30-2023-10-25-pm.jpg', caption: '' },
    ],
  },
  {
    id: '21-22',
    label: '2021–22 Season',
    open: false,
    photos: [
      { file: 'photos/21-22/20220322-084047.jpg', caption: '' },
      { file: 'photos/21-22/20220322-084104.jpg', caption: '' },
      { file: 'photos/21-22/image.jpg', caption: '' },
      { file: 'photos/21-22/img-20220322-222017214.jpg', caption: '' },
      { file: 'photos/21-22/img-20220322-222436177.jpg', caption: '' },
      { file: 'photos/21-22/img-20220322-222448968.jpg', caption: '' },
      { file: 'photos/21-22/img-20220322-222520440.jpg', caption: '' },
      { file: 'photos/21-22/img-20220322-222729818.jpg', caption: '' },
      { file: 'photos/21-22/img-20220322-223406374.jpg', caption: '' },
      { file: 'photos/21-22/img-20220322-231612996.jpg', caption: '' },
      { file: 'photos/21-22/img-20220322-group-photo.jpg', caption: 'Group Photo' },
    ],
  },
  {
    id: '20-21',
    label: '2020–21 Season',
    open: false,
    photos: [
      { file: 'photos/20-21/20210329-220003-2.jpg', caption: '' },
      { file: 'photos/20-21/20210329-220003.jpg', caption: '' },
      { file: 'photos/20-21/20210329-220103.jpg', caption: '' },
      { file: 'photos/20-21/20210329-224237-2.jpg', caption: '' },
      { file: 'photos/20-21/20210329-224427-2.jpg', caption: '' },
      { file: 'photos/20-21/20210329-224513.jpg', caption: '' },
      { file: 'photos/20-21/20210329-224745.jpg', caption: '' },
      { file: 'photos/20-21/20210329-225751.jpg', caption: '' },
      { file: 'photos/20-21/20210329-wbp-group-picture.jpg', caption: 'Wbp Group Picture' },
      { file: 'photos/20-21/20210330-080741.jpg', caption: '' },
      { file: 'photos/20-21/20210330-080849.jpg', caption: '' },
      { file: 'photos/20-21/20210330-080918.jpg', caption: '' },
      { file: 'photos/20-21/20210330-080929.jpg', caption: '' },
      { file: 'photos/20-21/20210330-080939.jpg', caption: '' },
      { file: 'photos/20-21/20210330205342.jpg', caption: '' },
      { file: 'photos/20-21/20210627-205043.jpg', caption: '' },
      { file: 'photos/20-21/image.png', caption: '' },
      { file: 'photos/20-21/media-1617139562704-mar-30-2021-4-55-pm.jpg', caption: '' },
      { file: 'photos/20-21/media-1617139577135-mar-30-2021-4-55-pm.jpg', caption: '' },
      { file: 'photos/20-21/media-1617139579988-mar-30-2021-4-55-pm.jpg', caption: '' },
      { file: 'photos/20-21/media-1617139582934-mar-30-2021-4-55-pm.jpg', caption: '' },
      { file: 'photos/20-21/media-1617189352654-mar-30-2021-11-39-pm.jpg', caption: '' },
      { file: 'photos/20-21/media-1617189356710-mar-30-2021-11-39-pm.jpg', caption: '' },
      { file: 'photos/20-21/media-1617189358926-mar-30-2021-11-39-pm.jpg', caption: '' },
    ],
  },
  {
    id: '19-20',
    label: '2019–20 Season',
    open: false,
    photos: [
      { file: 'photos/19-20/20200903-190005.jpg', caption: '' },
      { file: 'photos/19-20/20200903-190101.jpg', caption: '' },
      { file: 'photos/19-20/20200903-190124.jpg', caption: '' },
      { file: 'photos/19-20/20200903-190216.jpg', caption: '' },
      { file: 'photos/19-20/20200903-190305.jpg', caption: '' },
      { file: 'photos/19-20/image0.jpeg', caption: '' },
      { file: 'photos/19-20/img-0657.jpg', caption: '' },
      { file: 'photos/19-20/img-5371.jpg', caption: '' },
      { file: 'photos/19-20/img-5373.jpg', caption: '' },
      { file: 'photos/19-20/img-5374.jpg', caption: '' },
      { file: 'photos/19-20/img-5380-3.jpg', caption: '' },
      { file: 'photos/19-20/img-5380.jpg', caption: '' },
      { file: 'photos/19-20/img-5807.jpg', caption: '' },
    ],
  },
  {
    id: '18-19',
    label: '2018–19 Season',
    open: false,
    photos: [
      { file: 'photos/18-19/20190302-141458.jpg', caption: '' },
      { file: 'photos/18-19/20190318-204457.jpg', caption: '' },
      { file: 'photos/18-19/20190318-204502.jpg', caption: '' },
      { file: 'photos/18-19/20190318-215259.jpg', caption: '' },
      { file: 'photos/18-19/20190318-215307.jpg', caption: '' },
      { file: 'photos/18-19/20190318-215932.jpg', caption: '' },
      { file: 'photos/18-19/20190318-215955.jpg', caption: '' },
      { file: 'photos/18-19/20190318-220031.jpg', caption: '' },
      { file: 'photos/18-19/20190319-121742.jpg', caption: '' },
      { file: 'photos/18-19/screenshot-20190318-225644-photos.jpg', caption: '' },
    ],
  },
  {
    id: '17-18',
    label: '2017–18 Season',
    open: false,
    photos: [
      { file: 'photos/17-18/20180828-211149.jpg', caption: '' },
      { file: 'photos/17-18/20180828-211248.jpg', caption: '' },
    ],
  },
  {
    id: '16-17',
    label: '2016–17 Season',
    open: false,
    photos: [
      { file: 'photos/16-17/img-1534.jpg', caption: '' },
      { file: 'photos/16-17/img-1535.jpg', caption: '' },
      { file: 'photos/16-17/img-1536.jpg', caption: '' },
      { file: 'photos/16-17/img-1537.jpg', caption: '' },
      { file: 'photos/16-17/img-1539-1.jpg', caption: '' },
      { file: 'photos/16-17/img-1541.jpg', caption: '' },
      { file: 'photos/16-17/img-1542.jpg', caption: '' },
    ],
  },
]
