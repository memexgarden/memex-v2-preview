-- Extracted page text rows for the 4 additional public PDFs in the diverse demo library.

begin;

insert into public.pdf_document_pages (id, content_entity_id, page_number, text, created_at, updated_at)
values
    ('21b77b79-66d7-5dc5-b75b-03af74be133a'::uuid, '2cca6da9-eb74-5fa3-aa7f-1b7563cf2ff4'::uuid, 1, '```markdown
Astronomy & Astrophysics manuscript no. 1407+0453

March 20, 2024

©ESO 2024

# A horseshoe-shaped ring of diffuse emission detected at 1.4 GHz

Shobha Kumari$^{1}$ and Sabyasachi Pal$^{1}$

Midnapore City College, Kuturia, Bhadutala, Paschim Medinipur, West Bengal, 721129, India *

March 20, 2024

## ABSTRACT

We identify a horseshoe-shaped ring (HSR) of diffuse emission in J1407+0453 from the Faint Images of Radio Sky at Twenty-cm (FIRST) survey using the Very Large Array telescope at 1.4 GHz. An optical galaxy, SDSSJ140709.01+045302.1, is present near the limb of the HSR of J1407+0453, with a spectroscopic redshift of $z = 0.13360$. The total extent of the source, including the diffuse emission of J1407+0453, is 65 arcsec (with a physical extent of 160 kpc), whereas the diameter of the HSR is approximately 10 arcsec (25 kpc). The flux density of the HSR is ~47 mJy at 1400 MHz, whereas the flux densities of the whole diffuse emission of J1407+0453 at 1400 MHz and 150 MHz are 172 mJy and 763 mJy, respectively. We measure the radio luminosity of HSR J1407+0453 as $1.94 \times 10^{24} \text{ W Hz}^{-1}$, with a spectral index, $\alpha_{150}^{1400} = -0.67$. The black hole mass of J1407+0453 is $5.8 \times 10^8 \text{ M}_{\odot}$. We compare the HSR of diffuse emission of J1407+0453 with other discovered diffuse circular sources. The possible formation scenarios for J1407+0453 are discussed, so as to understand the nature of the source. We present a spectral index map of source J1407+0453 to study the spectral properties of the source.

**Key words.** galaxies: ISM–galaxies: active–galaxies: clusters: intracluster medium–galaxies: kinematics and dynamics

## 1. Introduction

Diffuse radio emission are typically found in radio halos, radio relics, and mini-halos (Feretti & Giovannini, 1996; Kempner et al., 2004), depending on their location in the cluster and the type of cluster (merging or cool-core). Clusters that show signs of merging processes are known to have radio halos at their centres (Feretti, 2002; Giovannini & Feretti, 2002) that are an arcmin or more in diameter (Feretti et al., 2021). Relics are located close to the edges of both the merging and relaxed clusters. Mini-halos are centrally placed, hosted in relaxed cool-core clusters, and typically found around powerful radio galaxies. Mini-halos are diffuse radio emission that are typically a few 100 kpc in size.

Diffuse extended emission in the Phoenix cluster (van Weeren et al., 2014), Perseus cluster (Sijbring, 1993), RXCJ1720.1+2638 (Giacintucci et al., 2014), and very recently the Abell 1413 cluster (Riseley et al., 2023) are examples of prototypes of the class of mini-halos. More commonly, the morphology of these diffuse sources has an irregular shape, but some radio relics also have more symmetric and roundish morphologies (e.g. A1664, A2443, Govoni et al., 2001; Cohen & Clarke, 2011). Here, it is worth noting that non-thermal diffuse emission can also be present outside the clusters, implying the existence of magnetic fields and relativistic particles in extremely low-density environments.

Apart from the diffuse emission associated with galaxy clusters, some roundish or horseshoe-shaped diffuse structures of about one arcmin or more in diameter have been observed in the simulation study of Dolag et al. (2023). Recently a circular symmetry extended diffuse radio emission (J1507+3013) around an elliptical galaxy was identified using the Very Large Array (VLA) Faint Images of Radio Sky at Twenty-cm (FIRST) survey (Kumari & Pal, 2024). The emergence of such diffuse emission, by taking a virial mass of $10^{12} \text{ M}_{\odot}$, may be favoured by merger-driven internal shocks, as is suggested by Dolag et al. (2023). The gravitationally hierarchical emergence of large-scale structures causes shocks in the intergalactic medium (IGM). Shocks can either re-accelerate prior relativistic electron populations produced by former active galactic nuclei (AGN) activity within a cluster or directly accelerate IGM thermal electrons (Pizzo et al., 2008). The discovery of radio emission from intergalactic shocks will have a significant impact on our understanding of cosmology and astrophysics because it will test theories about how structures form, confirm the existence of the previously unknown warm-hot intergalactic medium, and map its distribution (Keshet et al., 2004; Pizzo et al., 2008).

Recently, very faint, edge-brightened diffuse radio emission, popularly known as odd radio circles (ORCs), have been identified using the pilot survey of the Evolutionary Map of the Universe (EMU; Norris et al., 2021a). Using this survey, three ORCs (ORC1 = ORC J2103−6200, ORC J2058−5736 = ORC2, and ORC J2059−5736 = ORC3) have been discovered at high galactic latitudes (Norris et al., 2021b). Using Giant Metrewave Radio Telescope (GMRT) archival data of Venturi et al. (2017) (Proposal ID: 23_017) at 325 MHz (discussed in Norris et al. (2021b)), Australian Square Kilometre Array Pathfinder (ASKAP) data at 944 MHz (Koribalski et al., 2021), and LOFAR Two-metre Sky Survey DR2 (LoTSS DR2) at 144 MHz (Omar, 2022c), three more ORCs have been discovered. Previously, Norris et al. (2021b,c); Koribalski et al. (2021); Norris et al. (2022); Omar (2022a,b) discussed various scenarios for the formation of ORCs, including the spherical shock wave from the optical host galaxy, termination shock from the starburst wind, and interactions between the optical galaxies inside the ring of the structure.

The current paper discusses a newly identified horseshoe-shaped ring (HSR) of diffuse emission. The source identification is described in Sect. 2. In Sect. 3, we present our results. In Sect. 4, we compare our results with previously known similar sources

* E-mail: sabya.pal@gmail.com (SP)

Article number, page 1 of 6
arXiv:2312.13298v2 [astro-ph.GA] 19 Mar 2024
```', '2026-11-28T01:00:00.000Z'::timestamptz, '2026-11-28T01:00:00.000Z'::timestamptz),
    ('46817890-8dac-578a-89d5-35e8aac290db'::uuid, '2cca6da9-eb74-5fa3-aa7f-1b7563cf2ff4'::uuid, 2, 'A&A proofs: manuscript no. 1407+0453

<memex_pdf_image index="1" type="figure" source_ref="[ImageRef:53bd2ab8-f729-540f-8d2d-f2a778430c8c]">
Left panel of Figure 1. A greyscale contour plot showing radio flux density. The vertical axis is J2000 Declination, centered at 4°53''00", with markings from 30" to 30". The horizontal axis is J2000 Right Ascension, ranging from 14h07m11s to 07s. A color bar on the right indicates flux density in units of (μJ/beam), scaling from 0 to 5x10⁻³. A red circle representing the beam size is in the bottom-left corner.</memex_pdf_image>

<memex_pdf_image index="2" type="figure" source_ref="[ImageRef:fab3118c-0b00-5075-a173-afacebe73922]">
Right panel of Figure 1. An optical image overlaid with white contours. The background is a reddish-brown astronomical image showing point sources and diffuse emission. The contours represent the same radio data as the left panel. The axes are identical: J2000 Declination (vertical) and J2000 Right Ascension (horizontal). A red circle for the beam size is in the bottom-left corner.</memex_pdf_image>

Fig. 1. Left: J1407+0453 at 1400 MHz. The grey scale represents the flux density of the source. Right: J1407+0453 at 1400 MHz in a contour overlaid with the optical image taken from the 9th data release of the Dark Energy Spectroscopic Instrument’s Legacy Imaging Surveys (DESI LS DR9; Schlegel et al., 2021). For both images, the contour levels are at 3σ×(1, 1.4, 2, 2.8, 4, 5.7, 8, 10, 11, 12, 12.5, 13.2, 13.5, 13.8, 14, 14.2, 14.3, 15), where σ = 133 μJy beam⁻¹ is the mean rms noise around the FIRST map.

and discuss the possible formation scenarios of J1407+0453. Section 5 summarises the results of this study. We used the following ΛCDM cosmology parameters for the current paper using the final full-mission Planck measurements of the CMB anisotropies (Aghanim et al., 2020): H₀ = 67.4 km s⁻¹ Mpc⁻¹, Ω_vac = 0.685, and Ω_m = 0.315.

## 2. A horseshoe-shaped ring of diffuse emission

We report a newly discovered HSR of diffuse emission in J1407+0453 from the Faint Images of Radio Sky at Twenty-cm (FIRST) survey at 1.4 GHz using the Very Large Array (VLA) radio telescope (Becker et al., 1995; White et al., 1997). An optical galaxy is present near the limb of the horseshoe-shaped inner ring structure of J1407+0453, which may be the host of the diffuse source. The optical galaxy of HSR J1407+0453 has a spectroscopic redshift of 0.13360, obtained from SDSS (Ahumada et al., 2020). The total angular diameter of J1407+0453 is 65 arcsec, with a physical extent of approximately ~160 kpc, whereas the HSR has an angular diameter of 10 arcsec with a physical extent of ~ 25 kpc. The source diameter was measured by fitting a circle onto the source. Figure 1 shows the FIRST image of the HSR J1407+0453 at 1400 MHz.

The source presented in the current paper (J1407+0453) has also been detected in other surveys, such as the Tata Institute of Fundamental Research (TIFR) Giant Metre-wave Radio Telescope (GMRT) Sky Survey (TGSS) at 150 MHz (Intema et al., 2017), the National Radio Astronomy Observatory (NRAO) VLA Sky Survey (NVSS) at 1400 MHz (Condon et al., 1998), the VLA Sky Survey (VLASS) at 3 GHz (Lacy et al., 2020), the Galactic and Extragalactic All-sky Murchison Widefield Array (GLEAM) at 72–231 MHz (Hurley-Walker, 2017), and The Rapid ASKAP Continuum Survey (RACS) at 888 MHz (McConnell et al., 2020). All these surveys detected J1407+0453 as a point source, except for VLASS, which shows the diffuse emission structure of the source.

## 3. Results

### 3.1. Radio Properties of J1407+0453

We measure the spectral index of J1407+0453 between 1400 MHz and 150 MHz, using $F_\nu \propto \nu^\alpha$, where $F_\nu$ is the integrated flux density at frequency $\nu$ and $\alpha$ is the spectral index. The spectral index for the total diffuse emission of J1407+0453 is calculated as $\alpha_{150}^{1400} = -0.67 \pm 0.05$ using integrated radio flux densities of 172 and 763 mJy at 1400 MHz and 150 MHz, respectively, of the total diffuse emission of J1407+0453. Here, we use the NVSS (Condon et al., 1998) flux density instead of the FIRST because the FIRST survey is prone to flux density loss owing to the lack of short spacing (short baselines). The radio luminosity of the total diffuse emission of J1407+0453 at 1400 MHz is measured as $7.09 \times 10^{24}$ W Hz⁻¹ with the help of the standard formula (Donoso et al., 2009)

$$ L_{\text{rad}} = 4\pi D_L^2 F_\nu (1+z)^{\alpha-1}, \quad (1) $$

where $F_\nu$ is the flux density (W m⁻² Hz⁻¹) at a given frequency, $D_L$ is the luminosity distance to the source in metres (m), $\alpha$ is the spectral index, and $z$ is the redshift of J1407+0453 ($z = 0.13360$). The flux density of the HSR of J1407+0453 at 1400 MHz is measured as ~47 mJy. Using the flux density of the HSR, we calculate the radio luminosity of the HSR of J1407+0453 to be $1.94 \times 10^{24}$ W Hz⁻¹.

### 3.2. Spectral index map of J1407+0453

We present the spectral index map of J1407+0453 in Fig. 2 between 1400 MHz and 150 MHz. The typical error in the spectral index map is ~ 0.02. The error is nearly uniform, except at the edge of the radio emission, where it reaches 0.08. The contour plot in Fig. 2 shows the VLA FIRST image of J1407+0453 at 1400 MHz. The spectral index of HSR ranges from –0.4 to –0.5. The spectral index inside the ring is –0.65, whereas the spectral index of the outer region of the HSR becomes steeper, ranging from –0.55 to –0.95. Spectral steepening from the core to-', '2026-11-28T01:00:00.000Z'::timestamptz, '2026-11-28T01:00:00.000Z'::timestamptz),
    ('b77a6a96-30ff-501d-98da-1e520af0f978'::uuid, '2cca6da9-eb74-5fa3-aa7f-1b7563cf2ff4'::uuid, 3, '<memex_pdf_image index="1" type="chart" source_ref="[ImageRef:6ede33f1-5b31-5640-8326-797927966b29]">
Spectral index map of J1407+0453. The plot shows a central region with color-coded values overlaid by black contour lines representing the FIRST image intensity. The vertical axis is "J2000 Declination" ranging from 4°53''30" to 4°53''30". The horizontal axis is "J2000 Right Ascension" ranging from 14h07m11s to 07s. A red circle in the bottom-left corner indicates the beam size. A vertical color bar on the right displays the spectral index scale, ranging from -0.9 (dark blue/black) to -0.4 (pink/white).
</memex_pdf_image>', '2026-11-28T01:00:00.000Z'::timestamptz, '2026-11-28T01:00:00.000Z'::timestamptz),
    ('63d6a782-ee57-5489-9588-dba5c6ee39a3'::uuid, '2cca6da9-eb74-5fa3-aa7f-1b7563cf2ff4'::uuid, 4, 'A&A proofs: manuscript no. 1407+0453

<!-- Image (82, 69, 478, 302) -->
<memex_pdf_image index="1" type="figure" source_ref="[ImageRef:9db12ffc-a4fd-5dc8-8a5b-4ab4dfe8b788]">
Optical image of the J1407+0453 region showing several celestial objects against a dark background. The central object is labeled "Core". Other distinct objects are labeled with yellow capital letters: ''F'' at the top, ''A'' above the core, ''B'' to the right of the core, ''C'' below and to the right of the core, ''D'' below the core, and ''E'' to the left of the core. The image has a grainy texture typical of astronomical photography.
</memex_pdf_image>

Fig. 3. Optical image of J1407+0453 region taken from DESI LS DR9 (Schlegel et al., 2021).

and not in the radio core (see right panel of Fig. 1), whereas in ORCs 1, 4, and 5 the optical counterpart coincides with the radio core. Initially, only one outer ring was observed in ORC1, but in the MeerKAT observation, apart from the outer ring, an arc-like structure inside the ring (also referred to as a polar ring) was observed (Norris et al., 2022), whereas J1407+0453 contains only the horseshoe-shaped inner ring without an outer ring.

The WISE colours for J1407+0453 (W1-W2 = 0.13, W2-W3 = 1.24) and ORC1 (W1-W2 = 0.081, W2-W3 < 2.045) for the central object suggest that both of the sources are low-excitation radio galaxies (LERGs) (W1-W2 < 0.5 and 0.2 < W2-W3 < 4.5) (Prescott et al., 2018; Dabhade et al., 2020). The HSR of diffuse emission of J1407+0453 has a flux density of ~47 mJy at 1400 MHz in the FIRST image, whereas the total diffusion emission of J1407+0453 has radio flux densities of 172 mJy and 763 mJy at 1400 MHz and 150 MHz, respectively. Therefore, J1407+0453 has a significantly higher flux density than ORC1, ORC4, and ORC5, which have flux densities in the range of 1.9 mJy to 7 mJy at ~1 GHz. The spectral index of the HSR of diffuse emission of J1407+0453 ranges from -0.4 to -0.5, whereas the outer region of the HSR has a spectral index in the range of -0.55 to -0.95. So, J1407+0453 has a flatter radio spectrum in the periphery of the HSR and along the outer region of the HSR compared to the spectral indices of ORC1, ORC4, and ORC5, as they have a very steep spectral index $\le$-0.9 (Norris et al., 2021b,c, 2022; Koribalski et al., 2021).

The physical extent of the HSR ring of J1407+0453 is ~25 kpc with a spectroscopic redshift of 0.13360, whereas the physical extents of ORC1, ORC4, and ORC5 lie in the range of 100-450 kpc (with available photometric redshifts in the range of 0.39-0.55).

The black hole mass of J1407+0453 is $5.8 \times 10^8 M_\odot$, whereas that of ORC5 is $7.5 \times 10^8 M_\odot$. The radio luminosity of the HSR of J1407+0453 is $1.94 \times 10^{24}$ W Hz$^{-1}$ and that of the total diffuse emission of J1407+0453 is $7.09 \times 10^{24}$ W Hz$^{-1}$, whereas for ORC1, ORC4, and ORC5, the radio luminosity is ~$10^{23}$ W Hz$^{-1}$. Thus, the black hole in J1407+0453 is less massive, but the ring is more luminous than those of ORC1, ORC4, and ORC5.

Morphologically, J1407+0453 and the previously discovered ORCs have similarities, with a ring of diffuse emission. However, as we compare J1407+0453 with ORC1, ORC4, and ORC5 above, J1407+0453 is more luminous, with a significantly strong flux density and a less steep spectrum. J1407+0453 also exhibits a horseshoe-shaped inner ring about ~25 kpc in size (much smaller than the ring observed in previously discovered ORCs; 100-450 kpc), and none of the ORCs exhibit such a horseshoe-shaped inner ring. Although the HSR of J1407+0453 is much smaller than that of the ORCs, the size of the total diffuse emission of J1407+0453 is ~160 kpc, which is comparable in size to that of the ORCs. However, we should be careful about the fact that there are only three ORCs known so far that are hosted by optical galaxies. More sources with similar properties are required to understand the nature of ORCs along with J1407+0453. It is also possible that J1407+0453 may be in its early phase, yet to lose its energy and become a low-power faint ORC, similar to other discovered ORCs.

Diffuse radio emission have also been observed in galaxy clusters such as mini-halos (Kempner et al., 2004). Mini-halos are often seen around radio galaxies within clusters. It should be noted that these mini-halos are significantly larger ($\ge$100 kpc in size) (Riseley et al., 2023) than J1407+0453. It is also difficult to classify J1407+0453 as a mini-halo because J1407+0453 is not associated with any galaxy cluster.

Another possibility is that the diffuse emission of J1407+0453 may represent the remains of a "fossil" radio galaxy (Kempner et al., 2004; Riseley et al., 2023), but that would be expected to have a very steep spectral index (<-1.5), which is not supported by the results presented in the current paper for J1407+0453.

### 4.2. Formation scenarios of J1407+0453

In the following, we discuss some plausible formation scenarios for J1407+0453. One of the possibilities for the formation of J1407+0453 could be the shocks produced in post-starburst galaxies by tidal disruption events around the core of super-massive black holes (as was previously discussed for the formation of circular diffuse sources like ORCs) (Omar, 2022a,b). This could also be considered for diffuse sources with optical host galaxies near their geometrical centre, as is observed in J1407+0453.

Another possible hypothesis is that J1407+0453 could be the result of a giant blast wave in the central galaxy (Norris et al., 2021b,c, 2022; Koribalski et al., 2021). This blast wave produces an HSR of diffuse radio emission that appears as edge-brightened discs similar to planetary nebulae or supernova remnants (SNRs). The radio emission is likely produced due to the synchrotron emission caused by accelerated electrons as a result of the shock (Downes et al., 2002; Cao & Wang, 2012; Ricci et al., 2021). A binary SMBH merger in the centre of the galaxy could produce such a spherical shock (Bode et al., 2012); thus, we would expect to observe a magnetic field in the ring that is largely tangential and orthogonal to the velocity of the shock, such as SNRs or cluster relics.

Recently, a simulation study of Dolag et al. (2023) explained the internal merger shocks produced around some galaxies by matching several observed properties of the neighbouring galaxy. This simulation study shows that shocks produced by strong galactic merger events cause circular radio emission (structure) with a virial mass of $10^{13} M_\odot$ (Dolag et al., 2023). In their simulation, a major merger event at z = 0.7 is possibly responsible for driving two subsequent shocks far beyond the virial radius propagation (Dolag et al., 2023). In this propagation, roundish- or horseshoe-shaped, roughly arcmin-size structures of diffuse emission are produced (Dolag et al., 2023), similar to J1407+0453 presented in the current paper. Noteworthy, Dolag et al. (2023) discovered radio rings that are far fainter and larger than the HSR observed in J1407+0453.

Article number, page 4 of 6', '2026-11-28T01:00:00.000Z'::timestamptz, '2026-11-28T01:00:00.000Z'::timestamptz),
    ('531dbd17-7be2-58c5-84a1-bb460a6fe8df'::uuid, '2cca6da9-eb74-5fa3-aa7f-1b7563cf2ff4'::uuid, 5, 'Kumari & Pal: A horseshoe-shaped ring of diffuse emission

There are six nearby optical sources within an angular diameter of 1 arcmin from the optical core of J1407+0453 (as is discussed in Sect. 3.3). The nearest optical galaxies are A (photometric redshift of 0.158±0.021) and C (photometric redshift of 0.125±0.008), with projected distances from the optical host galaxy of 31 and 44 kpc, respectively. The presented uncertainties on the redshifts for optical galaxies A, B, C, D, E, and F (see Fig. 3) suggest that these galaxies are several Mpc from each other. However, uncertainties are often underestimated, and thus galaxies may be associated. Therefore, it is possible that J1407+0453 is the result of the production of shock waves that led to the ring-like diffuse structure of J1407+0453, as is discussed above and observed in Dolag et al. (2023).

Here, it should be noted that the elliptical host galaxy of J1407+0453 is located on the limb of the horseshoe shape rather than in the centre. Therefore, this morphology may not be consistent with the emission of a spherical shockwave from an elliptical optical galaxy.

The horseshoe-shaped inner ring of J1407+0453 resembles the morphology of narrow angle-tailed (NAT) sources (Misaglia et al., 2019; Bhukta et al., 2022; Sasmal et al., 2022; Pal & Kumari, 2023). However, most of the previously discovered NAT sources are associated with a cluster of galaxies, and for J1407+0453 no associated galaxy cluster is identified. For NAT sources, the optical counterparts are located near the centre of the bent structure between the two warm spots (Bhukta et al., 2022). However, the HSR of J1407+0453 does not contain any symmetrical warm spots and the optical counterpart in J1407+0453 is offset from the centre. The optical counterpart is neither inside the ring nor located on the periphery of the ring; instead, the optical counterpart is located on the limb of the HSR. Therefore, J1407+0453 may not be a head-tailed source.

As J1407+0453 is unlikely to fall in the above-discussed classes of diffuse sources, it may represent a new class of strong and luminous extended diffuse sources hosted by an optical galaxy near the centre of the structure.

## 5. Conclusions

A diffuse source, J1407+0453, with a horseshoe-shaped inner ring is reported in this paper from the VLA FIRST survey at 1.4 GHz. The total angular diameter of J1407+0453 is 65 arcsec, whereas that of the HSR is ~10 arcsec (which is smaller than that of the previously known ring of ORCs). J1407+0453 is associated with an optically dense region with a bright compact optical host galaxy identified near the limb of the HSR and six nearby optical galaxies within an angular distance of 1 arcmin from the core of the optical host galaxy. J1407+0453 could be the early, young phase of an ORC object hosted by an optical galaxy or it can be a new class of object that needs to be studied in detail with more samples. The structure of such diffuse emission, as is presented in the current paper in J1407+0453, can also be seen in the class of mini-halos and fossil radio galaxies. J1407+0453 may not be a mini-halo or fossil radio galaxy because J1407+0453 is not associated with any galaxy cluster (required for mini-halo sources), and nor does it possess a steep spectrum (<-1.5) (needed for fossil radio galaxies). In this paper, we discuss some possible scenarios for the formation of J1407+0453.

Further follow-up multi-wavelength observations are encouraged to study the nature of the diffuse emission of J1407+0453. Deep X-ray observations and studies are also required to detect any energetic events inside the HSR of J1407+0453 that may cause the diffuse emission in the structure.

**Acknowledgements.** We thank the anonymous reviewer for helpful suggestions. This paper used Sloan Digital Sky Survey V data. Funding for the Sloan Digital Sky Survey V has been provided by the Alfred P. Sloan Foundation, the Heising-Simons Foundation, the National Science Foundation, and the Participating Institutions. SDSS acknowledges support and resources from the Center for High-Performance Computing at the University of Utah. The photometric redshifts for the Legacy Surveys (PRLS) catalogue are used in this paper. The PRLS is funded by the U.S. Department of Energy Office of Science, Office of High Energy Physics via grant DE-SC0007914.

## References

Aghanim, N., Akrami, Y., Ashdown, M., et al. 2020, A&A, 641, 67
Ahumada, R., Allende, P. C., Almeida, A., et al. 2020, ApJS, 249, 21
Bode, T., Bogdanovi´c, T., Haas, R., et al. 2012, ApJ, 744, 45
Becker, R. H., White, R. L., & Helfand, D. J. 1995, ApJ, 450, 559
Bhukta, N., Pal, S., & Mondal, S. 2022, MNRAS, 516, 372
Cao, D., & Wang, X. Y. 2012, ApJ, 761, 111
Cohen, A. S., & Clarke, T. E. 2011, AJ, 141, 149
Condon, J. J., Cotton, W. D., Greisen, E. W., et al. 1998, AJ, 115, 1693
Dabhade, P., Mahato, M., Bagchi, J., et al. 2020, A&A, 635, A5
Dey, A., Schlegel, D. J., Lang, D., et al. 2019, AJ, 157, 29pp
Dolag, K., Boss, L. M., Koribalski, B. S., Steinwandl, U. P., & Valentini, M. 2023, ApJ, 945, 74
Downes, T. P., Duffy, P., & Komissarov, S. S. 2002, MNRAS, 332, 144
Donoso, E., Best, P. N., & Kauffmann, G. 2009, MNRAS, 392, 617
Ferrarese, L., & Merritt, D. 2000, ApJ, 539, L9
Feretti, L., & Giovannini, G. 1996, in Extragalactic Radio Sources, ed. R. D. Ekers, C. Fanti, & L. Padrielli, IAU Symp., 175, 333
Feretti, L. 2002, In: Universe Low Radio Freq. IAU, 199, 133
Feretti, L., Giovannini, G., Govoni, F., & Murgia, M. 2012, A&ARv, 20, 54
Gebhardt, K., Bender, R., Bower, G., et al. 2000, ApJ, 539, L13
Giacintucci, S., Markevitch, M., Brunetti, G., et al. 2014, ApJ, 795, 73
Giovannini, G., & Feretti, L. 2002, In: Astrophys space sci libr, vol 272. Kluwer Academic, Dordrecht, p 197
Govoni, F., Feretti, L., Giovannini, G., et al. 2001, A&A, 376, 803
Hurley-Walker, N. 2017, MNRAS, 464, 1146
Intema, H. T., Jagannathan, P., Mooley, K. P., & Frail, D. A. 2017, A&A, 598, A78
Kempner, J. C., Blanton, E. L., Clarke, T. E., Enßlin, T. A., Johnston-Hollitt, M., Rudnick, L. 2004, in Reiprich, T., Kempner, J., Soker, N., eds, The Riddle of Cooling Flows in Galaxies and Clusters of galaxies. p. 335
Keshet, U., Waxman, E., & Loeb, A. 2004, New Astron. Rev., 48, 1119
Koribalski, B. S., Norris, R. P., Andernach, H., et al. 2021, MNRAS, 505, L11
Kumari, S., & Pal, S. 2024, MNRAS, 527, 11233
Lacy, M., Baum, S. A., Chandler, C. J., et al. 2020, PASP, 132, 035001
McConnell, D., Hale, C., Lenc, E., et al. 2020, PASA, 37, E048
Missaglia, V., Massaro, F., Capetti, A., et al. 2019, A&A, 626, A8
Norris, R. P., Marvel, J., Collier, J. D., et al. 2021a, PASA, 38, e046', '2026-11-28T01:00:00.000Z'::timestamptz, '2026-11-28T01:00:00.000Z'::timestamptz),
    ('554cf6d4-271c-57e9-a740-3b35d6b7decb'::uuid, '2cca6da9-eb74-5fa3-aa7f-1b7563cf2ff4'::uuid, 6, 'A&A proofs: manuscript no. 1407+0453

Norris, R. P., Intema, H. T., Kapińska, A. D., et al. 2021b, PASA, 38, E003
Norris, R. P., Crawford, E., & Macgregor, P. 2021c, Galaxies, 9, 83
Norris, R. P., Collier, J. D., Crocker, R. M., et al. 2022 MNRAS, 513, 1300
Omar, A. 2022a, MNRAS, 513, L101
Omar, A. 2022b, MNRAS, 516, L43
Omar, A. 2022c, RNAAS, 6, 100
Pal, S., & Kumari, S. 2023, JoAA, 44, 17
Pizzo, R. F., de Bruyn, A. G., Feretti, L., & Govoni, F. 2008, A&A, 481, L91
Prescott, M., Whittam, I. H., Jarvis, M. J., et al. 2018, MNRAS, 480, 707
Ricci, R., Troja, E., Bruni, G., et al. 2021, MNRAS, 500, 1708
Riseley, C. J., Biava, N., Lusetti, G., et al. 2023, MNRAS, 524, 6052
Sadler, E. M., Jackson, C. A., Cannon, R.D., et al. 2002, MN-RAS, 329, 227
Sasmal, T. K., Bera, S., Pal, S., & Mondal, S. 2022, ApJS, 259, 31
Schlegel, D., Dey, A., Herrera, D., et al. 2021, in American Astronomical Society Meeting Abstracts, Vol. 53, American Astronomical Society Meeting Abstracts, 235.03
Sijbring, L. G. 1993, A radio continuum and HI line study of the perseus cluster. PhD thesis, Groningen: Rijksuniversiteit.
van Weeren, R. J., Intema, H. T., Lal, D. V., et al. 2014, APJL, 786, L17
Venturi, T., et al. 2017, A&A, 603, A125
White, R. L., Becker, R. H., Helfand, D. J., Gregg, M. D. 1997, ApJ, 475, 479
Wright, E. L., Eisenhardt, P. R. M., Mainzer, A. K., et al. 2010, AJ, 140, 1868

Article number, page 6 of 6', '2026-11-28T01:00:00.000Z'::timestamptz, '2026-11-28T01:00:00.000Z'::timestamptz),
    ('a5a6d002-4fb0-5194-94d3-669de287aa8f'::uuid, 'f1c645e3-f523-5016-9785-900aeb8e63a9'::uuid, 1, '<memex_pdf_image index="1" type="figure|diagram|chart|photo|table|other" source_ref="none">
Concise textual representation of the visual, including any visible labels, legends, axes, and important text.
</memex_pdf_image>', '2026-10-31T10:00:00.000Z'::timestamptz, '2026-10-31T10:00:00.000Z'::timestamptz),
    ('97925315-d2e1-571c-9280-333350d002b9'::uuid, 'f1c645e3-f523-5016-9785-900aeb8e63a9'::uuid, 2, 'in terms of their development, practical application, or both, have not yet reached their full potential, as such they are emerging figuratively into prominence from obscurity or nonexistence, for example artificial intelligence. Emerging technology can refer to new technical developments or to the continuous improvement of an existing technology. The future of artificial intelligence (AI) and knowledge management has been discussed at length, as well as the relation between the two (Liebowitz, 2001). Knowledge ManagementIn a variety of situations, knowledge management is the fastest and easiest way for an organization to add value.

Knowledge management is also becoming increasingly important due to the rapid changes of needs, processes, and the process of bringing management systems into dialogue when the proposed strategy is aligned with the emerging technologies employed by the organization. Having innovative capabilities arising from emerging technologies, which are meeting the needs and expectations of society, allows organizations to remain competitive, consistent in meeting expectations and needs, and differentiate systems based on conceptualized knowledge. The organization can use this knowledge to more effectively communicate with its partners and customers, which in turn allows them to make better decisions in response to an issue when addressing it. Emerging technologies have made it possible for partners to access the information gathered from various sources, which is helpful for the decision-making process.

**3. Emerging Technologies Underpinning Knowledge Management.** Since the 1990s, technology has played a major role in transforming almost everything about organizations'' day-to-day operations. Increasingly, organizations are introducing knowledge management initiatives in order to spread their programs. Davenport (1998) states that knowledge is framed experiences, values, and context as expert insights that provide a framework for evaluating & incorporating new information. In order for the organizations to adopt a knowledge management approach in line with the emerging technologies, the first fundamental aspect is an increased level of responsiveness to the organization''s customers and partners. In terms of the development and expansion of a business, the knowledge that is gathered about the people within the organization is valuable for the organization. Obtaining this knowledge may be difficult in some instances, unless emerging technologies make it more straightforward to collect and assemble this information from a variety of sources. It is possible, for instance, to collect different applications and data structures and assemble conclusive demands, and then develop definitive requests based on those demands.

**4. Challenges Associated with Knowledge Management and Emerging Technologies.** There are a number of dynamic challenges that have emerged from the emergence of new technologies that need to be addressed if knowledge management processes are to become more effective for organizations. It is crucial that knowledge management strategists within organizations consider these challenges and develop strategies that ensure that the recommendations they make in the area of knowledge management help them to meet their obligations towards consumers and other stakeholders. It is important to note here that there is an issue that needs to be addressed. Furthermore, it is also important to keep in mind that one of the challenges we are likely to face when we implement knowledge management concerning emerging technologies and connected systems has to do with the fact that we are dealing with relatively new systems. In addition to', '2026-10-31T10:00:00.000Z'::timestamptz, '2026-10-31T10:00:00.000Z'::timestamptz),
    ('161f85b7-41f9-5a4f-9889-1455ba4bd583'::uuid, 'f1c645e3-f523-5016-9785-900aeb8e63a9'::uuid, 3, 'those reasons, it is also recommended that we keep in mind that even though there are standards governing how these systems should be implemented, they are still a bit underdeveloped. There is a possibility that in the future, an organization''s knowledge strategy may be faced with ethical dilemmas arising from the use of new technologies associated with its knowledge strategy. In summary, knowledge management is evolving from a tool for process improvements and marginal efficiency to a key element of innovation that will underpin the future of organizations worldwide.

5. **Solution.** Whenever it comes to knowledge management, emerging technologies should suggest options to users, rather than forcing them on them. Knowledge management systems should not be controlled by technology, neither should technology produce direct effects, nor should technology dictate how knowledge management systems should be managed. There is no question that at the end of the day, it is ultimately up to society to determine what they want to do with emerging technologies that impact knowledge management. What knowledge management technology should be able to do is simply shed a light on the numerous possibilities that are available to them regarding knowledge creation, knowledge exchange, and knowledge management. It is ultimately the decision of intelligent individuals handling these complex systems that will ultimately determine the outcome. It is no secret that emerging technologies are a necessary part of creating a knowledge strategy for organizations, as is the use of knowledge systems. Nonetheless, the purpose of the knowledge management systems and tools is ultimately to assist the organization in achieving a competitive advantage and shouldn''t be used to control or dictate the knowledge management pipeline. There are many technical aspects to the new technology that are causing it to be highly fragmented, with a range of uses in various parts of society. Consequently, there is no one solution that will fit all organizations utilizing new technologies for knowledge management and we need to look at each case on its own merit, which may serve as the basis of future research for the societies.

6. **Conclusion.** In the context of emerging technologies, the function of knowledge management is to improve responsiveness to partners and customers, increase the ability to solve problems, and develop individual competencies. Knowledge management is one of the greatest assets of the organization; it is able to make well-informed decisions and to retain the knowledge in the organization for future use if needed. Incorporating a knowledge management system and emerging technologies within an organization gives insight into the opportunities that may arise, which prompts responses to selected issues and services.

Increasing the accuracy of decision-making through the use of knowledge management and emerging technologies is crucial for an organization''s success. To succeed in this process, data must be collected, the first step in the process. Having collected and organized the data, and having organized the results in an appropriate manner, it is important to draw conclusions about the implications of the collected data. Within a few years, the majority of knowledge will likely come from new technologies and computerized systems, enabling organizations to make more informed decisions and to manage information more efficiently and effectively.', '2026-10-31T10:00:00.000Z'::timestamptz, '2026-10-31T10:00:00.000Z'::timestamptz),
    ('c8b457f2-01ac-5add-abca-65539aed6f1b'::uuid, 'f1c645e3-f523-5016-9785-900aeb8e63a9'::uuid, 4, '# References

1. Barclay, R. O., & Murray, P. C. (1997). What is knowledge management. *Knowledge praxis*, 19(1), 1-10.

2. Baskerville, R., & Dulipovici, A. (2006). The theoretical foundations of knowledge management. Knowledge Management Research & Practice, 4(2), 83-105.

3. Becerra-Fernandez, I., & Sabherwal, R. (2014). Knowledge management: Systems and processes. Routledge.

4. Bell, D. (1973), The Coming of Post-industrial Society, Basic Books, New York, NY.

5. Bell, D. (1978), The Cultural Contradictions of Capitalism, Heinemann, London.

6. Davenport, Thomas H., DeLong, D.W., and Beers, M.C. (1998). “Successful Knowledge Management Projects,” Sloan Management Review 39 (2), p.43-57.

7. 

8. Gandon, F. (2002). Distributed Artificial Intelligence and Knowledge Management: ontologies and multi-agent systems for a corporate semantic web (Doctoral dissertation, Université Nice Sophia Antipolis).

9. Gupta, B., Iyer, L. S., & Aronson, J. E. (2000). Knowledge management: practices and challenges. Industrial management & data systems.

10. McKern, B. (1996), `Building management performance for the 21st century`, Practising Manager, Vol. 17 No. 1, October, pp. 13-18.

11. Liebowitz, J., & Wright, K. (1999). Does measuring knowledge make cents? Expert Systems With Applications, 17, 99–103.

12. Liebowitz, J. (2001). Knowledge management and its link to artificial intelligence. *Expert systems with applications*, 20(1), 1-6.

13. Liebowitz, J. (2006). Strategic intelligence: business intelligence, competitive intelligence, and knowledge management. Auerbach Publications.

14. Liebowitz, J. (2019). Building organizational intelligence: A knowledge management primer. CRC press.

15. Nemati, H. R., Steiger, D. M., Iyer, L. S., & Herschel, R. T. (2002). Knowledge warehouse: an architectural integration of knowledge management, decision support, artificial intelligence and data warehousing. Decision Support Systems, 33(2), 143-161.

16. O’Leary, D. E. (1998). Using AI in knowledge management: Knowledge bases and ontologies. IEEE Intelligent Systems and Their Applications, 13(3), 34-39.

17. O’Leary, D. E. (1998). Enterprise knowledge management. Computer, 31(3), 54-61.

18. Wiig, K. M. (1997). Knowledge management: an introduction and perspective. Journal of knowledge Management.

19. Ponelis, S., & Fairer-Wessels, F. A. (1998). Knowledge management: A literature overview. South African journal of library and information science, 66(1), 1-9.', '2026-10-31T10:00:00.000Z'::timestamptz, '2026-10-31T10:00:00.000Z'::timestamptz),
    ('7c9c3384-d919-58d8-afbf-ed6df61cd749'::uuid, 'f1c645e3-f523-5016-9785-900aeb8e63a9'::uuid, 5, '20. Wiig, K. M. (1999). What future knowledge management users may expect. *Journal of knowledge management*.

21. Tiwari, S. P. (2022). Information and communication technology initiatives for knowledge sharing in agriculture. arXiv preprint arXiv:2202.08649.

22. Tiwari, S. P. (2022). Emerging Technologies: Factors Influencing Knowledge Sharing.

23. Tiwari, S. P. (2022). Organizational Competitiveness and Digital Governance Challenges. SocArXiv. March, 29.', '2026-10-31T10:00:00.000Z'::timestamptz, '2026-10-31T10:00:00.000Z'::timestamptz),
    ('81f2e01d-fa0c-5d0b-9c5b-0f160493dced'::uuid, 'fc769e0f-078a-5a6a-9a02-dccba3afb472'::uuid, 1, '<memex_pdf_image index="1" type="figure" source_ref="[ImageRef:f0d0a425-8413-5193-95f9-446e29bcc142]">
The journal logo for the Online Journal of Animal and Feed Research (OJA FR). The design features a grey globe with a black silhouette of livestock (cattle, sheep/goats) in an oval across the center. Below the globe is the URL ''http://www.ojafri.co'' and the acronym ''OJA FR'' written in decorative capital letters.
</memex_pdf_image>', '2026-10-29T07:00:00.000Z'::timestamptz, '2026-10-29T07:00:00.000Z'::timestamptz),
    ('58089131-bf58-538b-80eb-99f7774b1a9b'::uuid, 'fc769e0f-078a-5a6a-9a02-dccba3afb472'::uuid, 2, 'Here is the verbatim transcription of the page in Markdown, preserving the structure and including a marker for the table.

**SOURCES AND CONTRIBUTIONS OF POLYPHENOL OXIDASE (PPOS) IN ANIMAL NUTRITION**

**Sources of Polyphenol oxidase (PPOs)**
Differed researchers identified many sources of Phenolic compounds. Among major sources of phenolic compounds in human diets, vegetables, fruits and beverages are found. It is also indicated that food and agricultural products processing industries produces considerable amount of phenolics-rich by- products, which could be valuable natural sources of antioxidants (Balasundram et al., 2006). Despite there is a variation in PPO activity, isoforms and concentration, there are several plant sources of protein which are used for emulsification purpose but, the origin and concentration of PPO extract highly affects the degree of ruminal protection (Gadeyne et al., 2016).
According to Lee, (2014) among the screened forage grasses and legumes which are used for ruminant livestock feed only two, red clover (*Trifolium pratense*) and cocksfoot (*Dactylis glomerata*), have been found to have both a high PPO activity and substrate concentration. Camelina extracts especially camelina cake has also an important antioxidant properties which could be used as an easily accessible and cheap source of natural polyphenols, which could be eye-catching to the food and pharmaceutical industry (Terpinc et al., 2012). Some of sources of PPO which are characterized by different researchers are presented in (Table 1). Methods of characterization and the result found from each sources of PPO could be found from the corresponding references.

<memex_pdf_image index="1" type="table" source_ref="none">
Table 1 - Sources of Polyphenol oxidase (PPO)
Columns: Sources of PPO | References
Rows:
Apple (malus sylevestris var domestica) | (Holderbaum et al.,2010; Gadeyne et al., 2016; Fievez et al., 2016)
Anamur banana (Musa cavendishii) | (Unal, 2007)
Eggplant (Solanum melongena) | (Mishra et al., 2013; Gadeyne et al., 2016; Fievez et al., 2016)
Persimmon (Diospyros kaki L) | (Navarro et al., 2014)
Pineapple Peels (Ananas comosus L.) | (Gadeyne et al., 2016; Fievez et al., 2016)
Mango (mangifera indicacv.manila) | (Palma-Orozco et al., 2014)
Red clover (Trifolium pretense L.) | (Gadeyne et al., 2015; Gadeyne et al., 2016; Lee, et al., 2009;Yoruk et al., 2016; Webb et al, 2013; Fievez et al., 2016)
Tomato stems and leaves (Solanum lycopersicum L.) | (Thipyapong et al., 2004; Gadeyne et al., 2016)
Potato tuber peels (Solanum tuberosum L.) | (Ali et al., 2016; Ngadze, et al., 2012; Fievez et al., 2016)
Camelina sativa | (Terpinc et al, 2012)
Footer Note: Names in brackets are scientific names
</memex_pdf_image>

**CONTRIBUTION OF POLYPHENOL OXIDASE (PPOS) IN ANIMAL NUTRITION**

**Role polyphenol oxidase (PPOs) for ruminal protection of polyunsaturated oils**
Rumen microbes are important to utilize structural carbohydrates and non-protein nitrogen in ruminant nutrition. But they also lead to bio hydrogenation of oils such as polyunsaturated fatty acid (PUFA) and proteins which subsequently results in loss of nutrients for absorption which intern affects the health of animals leads to poor quality animal product (Fievez et al., 2016). Administration of PUFA oils in the diet of animal is stipulated to increase reproductive performance of animal and to increase healthier PUFA rich meat and milk (Gulliver et al., 2012).
Due to the aforementioned consequences polyunsaturated fatty acid (PUFA) degradation in the rumen several technologies have been created protect biohydrogenation of PUFA in the rumen, (Ashes et al, 1984; Sacakli & Tuncer, 2006; Gadeyne et al., 2015; Fievez et al., 2016). According to Lee et al., (2009) positive nutritional effect of red clover was observed with wilted and ensiled clover due to activation of the enzyme PPO during wilting followed by ensiling. In ruminant ration, polyunsaturated fatty acid (PUFA) which are important component of the diet are highly subjected to degradation by rumen microorganisms, which results in the loss of healthy value of PUFA (Gadeyne et al., 2015). Recently, a natural technology has been developed at Ghent University, Bioscience engineering laboratory to create rumen by-pass supplements. This technology relies on a process which is naturally occurring at ambient temperature and makes use of natural resources (Gadeyne et al., 2015). Formation of protein phenol matric is possible through an enzyme PPO extracted from a specific plants and addition of diphenol sources, these emulsion will protect the degradation of lipophilic nutrients by microbes in the rumen which leads to the transfer of non-degraded nutrients to the small intestine (Fievez et al., 2016). According to Gadeyne et al., (2015) ruminal BH is reduced when oils rich in PUFA are first emulsified in PPO extract of red clover with high PPO activity and presence of a diphenolic substrate is important to induce protection. The author suggests that the reason might be due to formation of denser cross linked protein layer in the interference and subsequent improvement in protected emulsions.

**Role of polyphenol oxidase (PPOs) for ruminal protein protection**
One of the major challenges in ruminant nutrition is improving the efficiency of nitrogen utilization (Dove and Milne, 1994 ; Hart et al., 2016). From the total ingested protein, up to 70 % of nitrogen is excreted which results in loss of

155
Citation: Chanie D, Fievez V and Tegegne F, Lamesegn D and Ayalew H (2019). Polyphenol oxidase containing extract: sources and contributions in animal nutrition- Online J. Anim. Feed Res., 9(4): 154-157. www.ojafr.ir', '2026-10-29T07:00:00.000Z'::timestamptz, '2026-10-29T07:00:00.000Z'::timestamptz),
    ('6c599b94-1374-5a23-92ef-f9d3d9e59291'::uuid, 'fc769e0f-078a-5a6a-9a02-dccba3afb472'::uuid, 3, 'productivity potential and sever land and water pollution (Hart et al., 2016). It is known that supplying extra quickly rumen-degradable protein (RDP) will not support rumen microbial metabolism and will result in inefficient use of crude protein (CP) by the rumen microflora and, subsequently, the animal rather it will result in formation of urea which in turn promotes the losses of N as urine (Lee, 2014a). For optimal performance in high producing animals there should be enough supply of rumen degradable protein to support microbial growth and bypass protein for normal photolytic digestion and absorption process in small intestine (Dove and Milne, 1994). Therefore, Increasing the rumen undegradable protein content of animal feed is very important to minimize the loss of nitrogen and consequently to improve nitrogen use efficiency and to avoid environmental pollution (Hart et al., 2016).

By-pass protein can be created through technological interventions like treatment with heat, Formaldehyde, acetic acid, tannic acid, lignosulfonate or xylose. The two most commonly used technologies are based on formaldehyde and xylose-heat treatment (Maillard reaction). However, the use of chemicals like formaldehyde is considered unhealthy and there is limited access to purchase. Heat-based treatments show disadvantages as they are energy demanding. Therefore, using PPOs for protecting ruminal protein degradation as a means of increasing undegradable protein (UDP) in the rumen has tremendous role to increase N-use efficiency (NUE) (Lee, 2014b).

The way for PPOs protection of plant protein in the rumen is not due to protease deactivation, rather it is the result of complexing protein. The complexed proteins which are the result of PPOs in the rumen minimizes protein degradability in the rumen which in turn increases undegraded dietary protein flow to the small intestine. However PPOs protection of plant protein and glycerol based PUFA due to deactivation of plant protease and lipase, rather than complexing protein (Kroll and Rawel, 2001; Lee, 2014).

If N intake is balanced in animal diet, PPOs protection of dietary protein could result in increase in N-use efficiency (NUE), but high amount of unbalanced dietary N with high amount of fermentable energy (FME) which could be supplied to maximize microbial protein production in the rumen will result in a loss of N and lower NUE (Lee, 2014b). It is also indicated that strategies of exploiting PPO mediated protein complexing could be very important to prevent the loss of dietary protein and to improve animal health through delivery of essential nutrients (Hart et al., 2016). According to the study conducted on red clover polyphenol oxidase: Activation, activity and efficacy under grazing, when the red clover tissues are damaged to a higher degree, rapid activation of latent PPO occurs with subsequent binding of phenols to protein. It is also indicated that wilting of red clover may assist the positive effect of red clover on plycerol based lipids and proteins in fresh forage and it would enhance the activation of *ortho*-quinone production and formation of protein–phenol complexes (Lee et al., 2009).

**CONCLUSION AND RECOMMENDATION**

From the document it could be concluded that proper utilization of Polyphenol Oxidase (PPOs) in the area of food processing industries and animal nutrition is vital for safe food production. It could be also drawn that PPO are vital enzymes to improve the productive performance of animals through their role in creation of rumen bypass supplements. To utilize PPO effectively and efficiently, further study on endogenous phenolic substrates available in various sources of the enzyme PPO and amount of diphenol to be added for each sources of enzyme is recommended.

**DECLARATIONS**

**Corresponding Author**
E-mail: demissie23@gmail.com; demissie.chanie@uog.edu.et

**Authors’ contribution**
All authors contributed equally to this work.

**Acknowledgements**
The author would like to thank Sylvia Decocker, secretariat at Gent University, Belgium, for her invaluable contribution in providing protected articles for free. My heartfelt appreciation also goes to Professor Veerle Fievez and Dr Firew Tegegne for providing me an insight on this interesting area.

**Conflict of interest**
The author declare no conflict of interest for the contents in the manuscript

**REFERENCES**

Ali HM, El-gizawy AM, El-bassiouny REI, & Saleh MA (2016). The role of various amino acids in enzymatic browning process in potato tubers, and identifying the browning products. *Food Chemistry*, 192, 879–885. https://doi.org/10.1016/j.foodchem.2015.07.100

Ashes JR, Mangan JL, & Sidhu GS (1984). Nutritional availability of amino acids from protein cross-linked to protect against degradation in the rumen. *The British Journal of Nutrition*, 52(2), 239–47. https://doi.org/10.1079/BJN19840092

Balasundram N, Sundram K, & Samman S (2006). Phenolic compounds in plants and agri-industrial by-products: Antioxidant activity, occurrence, and potential uses. *Food Chemistry*, 99(1), 191–203. https://doi.org/10.1016/j.foodchem.2005.07.042', '2026-10-29T07:00:00.000Z'::timestamptz, '2026-10-29T07:00:00.000Z'::timestamptz),
    ('cbd75169-9aaa-5704-a3a3-3574e0ef7f85'::uuid, 'fc769e0f-078a-5a6a-9a02-dccba3afb472'::uuid, 4, 'Boeckx T, Webster R, Winters AL, Webb KJ, Gay A, & Kingston-Smith AH (2015). Polyphenol oxidase-mediated protection against oxidative stress is not associated with enhanced photosynthetic efficiency. *Annals of Botany*, 116(4), 529–540. https://doi.org/10.1093/aob/mcv081

Bottino A, Degl’Innocenti E, Guidi L, Graziani GF, & V (2009). Bioactive compounds during storage of fresh-cut spinach: the role of endogenous ascorbic acid in the improvement of product quality. *J. Agric. Food Chem.*, 57, 2925–2931.

Dove H, Milne, JA (1994). Digesta flow and rumen microbial protein production in ewes grazing perennial ryegrass. *J. Agric. Res.*, 45, 1229–1245.

Fievez V, Gadeyne F, & Van Ranst G. (2016). Method to protect lipophilic nutrients against ruminal degradation. Retrieved from https://www.google.com/patents/WO2015091840A1?cl=en

Gadeyne F, De Neve N, Vlaeminck B, Claeys E, Van Der Meeren P, & Fievez V. (2016). Polyphenol Oxidase Containing Sidestreams as Emulsifiers of Rumen Bypass Linseed Oil Emulsions: Interfacial Characterization and Efficacy of Protection against In Vitro Ruminal Biohydrogenation. *Journal of Agricultural and Food Chemistry*, 64(19), 3749–3759. https://doi.org/10.1021/acs.jafc.6b01022

Gadeyne F, Ranst G Van, Vlaeminck B, Vossen E, Meeren P Van Der, & Fievez V. (2015). Protection of polyunsaturated oils against ruminal biohydrogenation and oxidation during storage using a polyphenol oxidase containing extract from red clover. *FOOD CHEMISTRY*, 171, 241–250. https://doi.org/10.1016/j.foodchem.2014.08.109

Getachew G, Dandekar AM, Pittroff W, DePeters EJ, Putnam DH, Goyal S, ... Uratsu S. (2009). Impacts of polyphenol oxidase enzyme expression in transgenic alfalfa on in vitro gas production and ruminal degradation of protein, and nitrogen release during ensiling. *Animal Feed Science and Technology*, 151(1-2), 44–54. https://doi.org/10.1016/j.anifeedsci.2008.11.008

Gisela Palma-Orozco, Norma A. Marrufo-Hernández, José G. Sampedro, and HN. (2014). Puri fi cation and Partial Biochemical Characterization of Polyphenol Oxidase from Mango (*Mangifera indica* cv. Manila). *Agriculture and Food Chemistry*, 62, 9832–9840. https://doi.org/10.1021/jf5029784

Gulliver CE, Friend MA, King BJ, & Clayton EH. (2012). The role of omega-3 polyunsaturated fatty acids in reproduction of sheep and cattle. *Animal Reproduction Science*, 131, 9–12.

Hajaji HEI, Lachkar N, Alaoui K, Cherrah Y, Farah A, Ennabli, A., ... Lachkar, M. (2011). Antioxidant activity, phytochemical screening, and total phenolic content of extracts from three genders of carob tree barks growing in Morocco. *Arabian Journal of Chemistry*, 4(3), 321–324. https://doi.org/10.1016/j.arabjc.2010.06.053

Hart EH, Onime LA, Davies TE, & Morphew RM. (2016). The effects of PPO activity on the proteome of ingested red clover and implications for improving the nutrition of grazing cattle. *Journal of Proteomics*, 141, 67–76. https://doi.org/10.1016/j.jprot.2016.04.023

Holderbaum DF, Tomoyuki K, Tsuyoshi K, MPG. (2010). Enzymatic Browning, Polyphenol Oxidase Activity, and Polyphenols in Four Apple Cultivars Dynamics during Fruit Development. Florianópolis-SC, 88034-001, Brazil: Hort Science.

Jawad M, Schoop R, Suter A, Klein P, & Eccles R. (2013). Perfil de eficacia y seguridad de Echinacea purpurea en la prevenci??n de episodios de resfriado com??n: Estudio cl??nico aleatorizado, doble ciego y controlado con placebo. *Revista de Fitoterapia*, 13(2), 125–135. https://doi.org/10.1002/jsfa

Judith Webb K, Cookson A, Allison G, Sullivan ML, and Winters AL. (2013). Gene Expression Patterns, Localization, and Substrates of Polyphenol Oxidase in Red Clover (*Trifolium pratense* L.). *Agriculture and Food Chemistry*, 7421–7430.

Kroll J and Rawel HM. (2001). Reactions of plant phenols with myoglobin: influence of chemical structure of the phenolic compounds. *J Food Sci.*, 66, 48–58.

Lee MRF. (2014a). Forage polyphenol oxidase and ruminant livestock nutrition. *Frontiers in Plant Science*, 5(December), 1–9. https://doi.org/10.3389/fpls.2014.00694

Lee MRF. (2014b). Forage polyphenol oxidase and ruminant livestock nutrition. *Frontiers in Plant Science*. https://doi.org/10.3389/fpls.2014.00694

Lee MRF, Tweed JKS, Minchin FR, & Winters AL. (2009). Animal Feed Science and Technology Red clover polyphenol oxidase : Activation , activity and efficacy under grazing, 149, 250–264. https://doi.org/10.1016/j.anifeedsci.2008.06.013

Merry RJ, Lee MRF, Davies DR, Dewhurst RJ, Moorbly JM, Scollan ND, Theodorou MK (2006). Effects of high-sugar ryegrass silage and mixtures with red clover silage on ruminal digestion. 1. In vitro and in vivo studies of nitrogen utilization. *J. Anim. Sci.*, 84, 3049–3060.

Mishra BB, Gautam S, & Sharma A. (2013). Free phenolics and polyphenol oxidase ( PPO ): The factors affecting post-cut browning in eggplant (*Solanum melongena*). *Food Chemistry*, 139(1-4), 105–114. https://doi.org/10.1016/j.foodchem.2013.01.074

Navarro JL, Tárrega A, Sentandreu MA, & Sentandreu E. (2014). Partial purification and characterization of polyphenol oxidase from persimmon, 157, 283–289. https://doi.org/10.1016/j.foodchem.2014.02.063

Ngadze E, Pathology P, & Africa S. (2012). Chlorogenic Acid , and Total Soluble Phenols in Resistance of Potatoes to Soft Rot, 96(2), 186–192.

Region A, Molla G, Regassa T, Lema Z, Leta G, & Duncan AJ. (2015). Assessment of livestock production systems , the potential of feed availability , farming system and livestock production problems in Fogera District , (March).

Sacakli P, & Tuncer SD. (2006). The effects of xylose treatment on rumen degradability and nutrient digestibility of soybean and cottonseed meals. *Asian-Australasian Journal of Animal Sciences*, 19(5), 655–660. https://doi.org/10.5713/ajas.2006.655

Araji S, Grammer TA, Gertzen R, Anderson SD, MM-P, Veberic R, et al. (2014). Novel Roles for the Polyphenol Oxidase Enzyme in Secondary Metabolism and the Regulation of Cell Death in Walnut. *Plant Physiol.*, 164, 1191–1203.

Terpinc P, Polak T, Makuc D, Ulrich NP, & Abramovi H. (2012). The occurrence and characterisation of phenolic compounds in Camelina sativa seed, cake and oil. *Food Chemistry*, 131(2), 580–589. https://doi.org/10.1016/j.foodchem.2011.09.033

Thippanyong P, Melkonian J, Wolfe DW, & Steffens JC. (2004). Suppression of polyphenol oxidases increases stress tolerance in tomato. *Plant Science*, 167(4), 693–703. https://doi.org/10.1016/j.plantsci.2004.04.008

Unal MU. (2007). Food Chemistry Properties of polyphenol oxidase from Anamur banana (*Musa cavendishii*), 100, 909–913. https://doi.org/10.1016/j.foodchem.2005.10.048

Yoruk R, Marshall MR, Ngadze E, Pathology P, Africa S, Palma-orozco G, ... Sharma A. (2016). The effects of PPO activity on the proteome of ingested red clover and implications for improving the nutrition of grazing cattle. *Food Chemistry*, 149(2), 67–76. https://doi.org/10.1016/j.foodchem.2008.06.013

Zhang Y, Krueger D, Durst R, Lee R, Wang D, Seeram N, Heber D (2009). International multidimensional authenticity specification (IMAS) algorithm for detection of commercial pomegranate juice adulteration. *J Agric Food Chem*, 57, 2550 – 2557.', '2026-10-29T07:00:00.000Z'::timestamptz, '2026-10-29T07:00:00.000Z'::timestamptz),
    ('670fd071-5746-52fe-b03f-33bb8d014894'::uuid, '5cba60e9-fe94-54cb-8008-9b82b6f23311'::uuid, 1, '# TinyLlama: An Open-Source Small Language Model

Peiyuan Zhang* Guangtao Zeng* Tianduo Wang Wei Lu
StatNLP Research Group
Singapore University of Technology and Design
{peiyuan_zhang, tianduo_wang, luwei}@sutd.edu.sg
guangtao_zeng@mymail.sutd.edu.sg

<memex_pdf_image index="1" type="figure" source_ref="[ImageRef:e8c4941c-af1b-5aa0-a464-d5f8985560ec]">
An illustration of a small, colorful llama with orange, purple, and pink fur. The llama has large eyes and is depicted in motion, surrounded by abstract geometric shapes and streaks of color against a white background.</memex_pdf_image>

## Abstract

We present TinyLlama, a compact 1.1B language model pretrained on around 1 trillion tokens for up to 3 epochs¹. Building on the architecture and tokenizer of Llama 2 (Touvron et al., 2023b), TinyLlama leverages various advances contributed by the open-source community, e.g., FlashAttention (Dao, 2023) and Lit-GPT (Lightning-AI, 2023), achieving better computational efficiency. Despite its relatively small size, TinyLlama demonstrates remarkable performance in a series of downstream tasks. It significantly outperforms existing open-source language models with comparable sizes. Our model checkpoints and code are publicly available on GitHub at https://github.com/jzhang38/TinyLlama.

## 1 Introduction

Recent progress in natural language processing (NLP) has been largely propelled by scaling up language model sizes (Brown et al., 2020; Chowdhery et al., 2022; Touvron et al., 2023a,b). Large Language Models (LLMs) pre-trained on extensive text corpora have demonstrated their effectiveness on a wide range of tasks (OpenAI, 2023; Touvron et al., 2023b). Some empirical studies demonstrated emergent abilities in LLMs, abilities that may only manifest in models with a sufficiently large number of parameters, such as few-shot prompting (Brown et al., 2020) and chain-of-thought reasoning (Wei et al., 2022). Other studies focus on modeling the scaling behavior of LLMs (Kaplan et al., 2020; Hoffmann et al., 2022). Hoffmann et al. (2022) suggest that, to train a compute-optimal model, the size of the model and the amount of training data should be increased proportionally. This provides a guideline on how to optimally select the model size and allocate the amount of training data when the compute budget is fixed.

---

*The first two authors contributed equally.
¹Our latest model, TinyLlama v1.1, is only trained for 2 trillion tokens. More details about this latest version will be elaborated in the later section.', '2026-10-21T12:00:00.000Z'::timestamptz, '2026-10-21T12:00:00.000Z'::timestamptz),
    ('8e09ed2d-65f2-5102-be59-1a9baeebb6dd'::uuid, '5cba60e9-fe94-54cb-8008-9b82b6f23311'::uuid, 2, 'Although these works show a clear preference on large models, the potential of training smaller models with larger datasets remains under-explored. Instead of training compute-optimal language models, Touvron et al. (2023a) highlight the importance of the inference budget, instead of focusing solely on training compute-optimal language models. Inference-optimal language models aim for optimal performance within specific inference constraints. This is achieved by training models with more tokens than what is recommended by the scaling law (Hoffmann et al., 2022). Touvron et al. (2023a) demonstrates that smaller models, when trained with more data, can match or even outperform their larger counterparts. Also, Thaddée (2023) suggest that existing scaling laws (Hoffmann et al., 2022) may not predict accurately in situations where smaller models are trained for longer periods.

Motivated by these new findings, this work focuses on exploring the behavior of smaller models when trained with a significantly larger number of tokens than what is suggested by the scaling law (Hoffmann et al., 2022). Specifically, we train a Transformer decoder-only model (Vaswani et al., 2017) with 1.1B parameters using up to 3 trillion tokens. To our knowledge, this is the first attempt to train a model with 1B parameters using such a large amount of data. Following the same architecture and tokenizer as Llama 2 (Touvron et al., 2023b), we name our model TinyLlama. TinyLlama shows competitive performance compared to existing open-source language models of similar sizes. Specifically, TinyLlama surpasses both OPT-1.3B (Zhang et al., 2022) and Pythia-1.4B (Biderman et al., 2023) in various downstream tasks. Our TinyLlama is open-source, aimed at improving accessibility for researchers in language model research. We believe its excellent performance and compact size make it an attractive platform for researchers and practitioners in language model research.

## 2 Pre-training

This section outlines the pre-training process of TinyLlama. First, We introduce how we composed the datasets used for pre-training. Next, we describe the model architecture and the hyperparameters implemented during the pre-training phase.

### 2.1 Pre-training data

We utilize a blend of natural language and code data to pre-train TinyLlama, drawing from two primary sources: SlimPajama (Soboleva et al., 2023) and the training data of StarCoder (Li et al., 2023). A detailed introduction to these two datasets is provided below.

**SlimPajama** It is a high-quality corpus specifically created for training large language models. This corpus, derived from RedPajama (Together Computer, 2023), underwent additional cleaning and deduplication processes. The original RedPajama corpus, an open-source research project, was designed to replicate the pretraining data of Llama (Touvron et al., 2023a) and contains over 1.2 trillion tokens. After extensive filtering to remove low-quality and duplicated content, SlimPajama retains only 50% of the original tokens from RedPajama.

**StarCoder Training Dataset** This dataset is collected to train StarCoder (Li et al., 2023), a powerful open-source large code language model. It contains code data in 86 programming languages. In addition to code, it also includes GitHub issues and text-code pairs that involve natural languages. As SlimPajama also contains data from GitHub², we remove the GitHub subset from SlimPajama and only sample code-related data from the StarCoder training dataset to avoid duplication.

After merging these two datasets, we obtained a combined total of approximately 950 billion tokens for pre-training, processed using the Llama tokenizer (Touvron et al., 2023a,b). TinyLlama is then trained on these tokens across approximately three epochs, cumulatively processing 3 trillion tokens. The training data is derived from the SlimPajama and Starcoder datasets at a sampling ratio of approximately 7:3.

### 2.2 Architecture

Following the series of the Llama models (Touvron et al., 2023a,b), our model is based on the decoder-only Transformer (Vaswani et al., 2017). The details of hyperparameters for our model architecture are provided in Table 1.

**Positional embedding** We use Rotary Positional Embedding (RoPE) (Su et al., 2021) to inject positional information into our model. RoPE is a widely adopted method recently used by many

---

<sup>2</sup> https://huggingface.co/datasets/cerebras/SlimPajama-627B', '2026-10-21T12:00:00.000Z'::timestamptz, '2026-10-21T12:00:00.000Z'::timestamptz),
    ('f5f08d46-7b33-59b6-9092-972fc6a701f9'::uuid, '5cba60e9-fe94-54cb-8008-9b82b6f23311'::uuid, 3, '<memex_pdf_image index="1" type="table" source_ref="none">
Table 1: The details of model architecture.
Columns: Hidden size, Intermediate Hidden Size, Context Len, Heads, Layers, Vocab size.
Row: 2,048 | 5,632 | 2,048 | 32 | 22 | 32,000
</memex_pdf_image>

<memex_pdf_image index="2" type="table" source_ref="none">
Table 2: Comparison of our training speed with Pythia-1.0B and MPT-1.3B.
Column Header: GPU Hours
Rows:
Pythia-1.0B: 4,830
MPT-1.3B: 7,920
TinyLlama: 3,456
</memex_pdf_image>', '2026-10-21T12:00:00.000Z'::timestamptz, '2026-10-21T12:00:00.000Z'::timestamptz),
    ('3f121cff-4411-5775-9aac-78999ca7cab7'::uuid, '5cba60e9-fe94-54cb-8008-9b82b6f23311'::uuid, 4, '<memex_pdf_image index="1" type="diagram" source_ref="none">
A flowchart illustrating the pre-training stages and specialization pipeline of TinyLlama v1.1. The process begins with "Initial pretrain with Slimpajama" (1.5T tokens). This branches into three parallel paths: 1) A green path for general pretraining using Slimpajama, resulting in TinyLlama-v1.1. 2) A blue path for code/math pretraining using Starcoder and Proofpile, resulting in TinyLlama-v1.1 Math&Code. 3) A yellow path for Chinese pretraining using Skypile, resulting in TinyLlama-v1.1 Chinese. Each specialized path consists of a "Continual pretraining" stage followed by a "Cool down" stage.
</memex_pdf_image>

# 2.5 Version 1.1

During the open, live phase of pre-training the first version of TinyLlama, a few implementation issues were identified within the training framework. For example, there were a few issues related to the learning rate scheduler$^5$ and data loading processes$^6$. We therefore re-trained a new model from scratch after fixing those issues. The new model is named **TinyLlama v1.1**. In addition to fixing all those implementation issues, we took the opportunity to incorporate several key modifications in TinyLlama v1.1:

*   To reduce communication overhead, we only shard the model parameters within a node in FSDP. We trained with a cluster consisting of 16 nodes, each equipped with four A100-40G GPUs, and set the batch size to approximately 1.8 million tokens.
*   We reduced the total number of pre-training tokens from 3 trillion to 2 trillion. Despite the reduction in training data volume, a marginal improvement in performance on downstream tasks was observed, as compared to the original TinyLlama (refer to Section 3).
*   Expanding beyond the singular pre-training phase of the original model, we introduced a three-stage pre-training process inspired by recent research (Wei et al., 2023). This includes basic pre-training, continual pre-training targeted at specific domains, and a cooldown phase. An illustrative overview of this approach is provided in Figure 1, with detailed discussions to follow in subsequent sections.

**Basic pre-training** In the first stage of the pre-training, we trained our model with only SlimPajama (Soboleva et al., 2023) to develop its commonsense reasoning capabilities. We only trained 1.5 trillion tokens during this stage, setting the foundation for more specialized training in subsequent stages.

**Continual pre-training with specific domain** During this phase, we diversified the training by incorporating three distinct types of corpora. The first corpus, identical to the basic pre-training stage, solely consisted of SlimPajama data (Soboleva et al., 2023). The second corpus combined code and mathematical content, leveraging integrations with Starcoder (Li et al., 2023) and Proof Pile 2 (Azerbayev et al., 2023). For Starcoder, we only considered the “Python” and “Jupyter” splits of the original Starcoder dataset. The third corpus focused on Chinese language data, utilizing Skypile (Wei et al., 2023). This strategic corpus diversity facilitated the development of three main TinyLlama v1.1 model variants, each tailored to a different need:

*   **TinyLlama v1.1**: A foundational model for general applications.
*   **TinyLlama v1.1 - Math&Code**: Enhanced specifically for mathematical and coding tasks.
*   **TinyLlama v1.1 - Chinese**: Specialized for processing and understanding Chinese text.

$^5$ https://github.com/jzhang38/TinyLlama/issues/27
$^6$ https://github.com/jzhang38/TinyLlama/issues/67', '2026-10-21T12:00:00.000Z'::timestamptz, '2026-10-21T12:00:00.000Z'::timestamptz),
    ('c6c4d0f0-35b1-5d0d-ae98-867319bbab26'::uuid, '5cba60e9-fe94-54cb-8008-9b82b6f23311'::uuid, 5, 'In this stage, all three variants are trained with 350 billion tokens. For the Math&Code and Chinese variants, we linearly increase the sampling proportion of the domain-specific corpus for the beginning 6 billion tokens. This warmup sampling increasing strategy was designed to gradually adjust the pre-training data distribution, aiming to ensure smoother and more stable training. Following this initial phase of adaptive sampling, we maintained a consistent sampling strategy for the remainder of the training until approximately 1.85 trillion tokens. Detailed of the data sampling ratios are provided in Appendix A.

**Cooldown** Implementing a cooldown phase is essential for enhancing model convergence towards the end of the pre-training process. Traditionally, this is achieved by modifying the learning rate, as seen in approaches like MiniCPM (Hu et al., 2024) and DeepSeek LLMs (Bi et al., 2024). However, due to the use of a cosine schedule for our model, the learning rate is already low at the later stage of training. Hence, we opted to modify the batch size instead. Specifically, during the cooldown stage, the batch size was increased from 1.8 million tokens to 7.2 million tokens, while maintaining the original cosine learning rate schedule. This adjustment was applied uniformly across all variants, with each undergoing an additional 150 billion tokens of training during this phase. The training curves for all three variants are shown in Figure 2.

<memex_pdf_image index="1" type="chart" source_ref="none">
Line chart titled "Training Loss for TinyLlama v1.1 models". X-axis: Total Tokens (range ~0.00 to 2.00e12). Y-axis: Validation Perplexity (range ~9 to 16). Three lines plotted:
- Blue line: TinyLlama v1.1 — starts high (~16), drops sharply then flattens near 9.5.
- Orange line: TinyLlama v1.1 Math & Code — similar drop, ends slightly above blue line (~9.7).
- Green line: TinyLlama v1.1 Chinese — follows same trend but ends highest (~10.2), with small upward fluctuation around 1.5e12 tokens.
All curves show steep decline early, then gradual leveling off.
</memex_pdf_image>

Figure 2: Training Loss for TinyLlama v1.1 models.

## 3 Results

We evaluate TinyLlama on a wide range of commonsense reasoning and problem-solving tasks and compare it with several existing open-source language models with similar model parameters.

**Baseline models** We primarily focus on language models with a decoder-only architecture, comprising approximately 1 billion parameters. Specifically, we compare TinyLlama with OPT-1.3B (Zhang et al., 2022), Pythia-1.0B, and Pythia-1.4B (Biderman et al., 2023).

**Commonsense reasoning tasks** To understand the commonsense reasoning ability of TinyLlama, we consider the following tasks: Hellaswag (Zellers et al., 2019), OpenBookQA (Mihaylov et al., 2018), WinoGrande (Sakaguchi et al., 2021), ARC-Easy and ARC-Challenge (Clark et al., 2018), BoolQ (Clark et al., 2019), and PIQA (Bisk et al., 2020). We adopt the Language Model Evaluation Harness framework (Gao et al., 2023) to evaluate the models. Following previous practice (Biderman et al., 2023), the models are evaluated in a zero-shot setting on these tasks. The results are presented in Table 3. We notice that all TinyLlama models outperform baselines on many of the tasks and obtain the highest averaged scores. As for the 3 TinyLlama v1.1 models, we found that the model can achieve the best hellaswag performance while only training on Slimpajama. It is interesting to observe that for the Chinese model, even though the continual pretraining stage involves 50% Chinese data, the model still maintains good performance in the English benchmark.

**Problem-solving tasks** We also evaluate TinyLlama’s problem-solving capabilities using the InstructEval benchmark (Chia et al., 2023). This benchmark includes the following tasks:

• Massive Multitask Language Understanding (MMLU) (Hendrycks et al., 2021): This task is used to measure a model’s world knowledge and problem-solving capabilities across various subjects. We evaluate the models in a 5-shot setting.', '2026-10-21T12:00:00.000Z'::timestamptz, '2026-10-21T12:00:00.000Z'::timestamptz),
    ('7c633371-0320-5ed2-97a5-41cf8a576a2c'::uuid, '5cba60e9-fe94-54cb-8008-9b82b6f23311'::uuid, 6, '<memex_pdf_image index="1" type="table" source_ref="none">
Table 3: Zero-shot performance on commonsense reasoning tasks.

| Model | HellaSwag | Obqa | WinoGrande | ARC-c | ARC-e | boolq | piqa | Avg |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| OPT-1.3B | 53.65 | 33.40 | 59.59 | 29.44 | 50.80 | 60.83 | 72.36 | 51.44 |
| Pythia-1.0B | 47.16 | 31.40 | 53.43 | 27.05 | 48.99 | 57.83 | 69.21 | 48.30 |
| Pythia-1.4B | 52.01 | 33.20 | 57.38 | 28.50 | 54.00 | **63.27** | 70.95 | 51.33 |
| TinyLlama v1.0 | 59.20 | 36.00 | 59.12 | 30.12 | 55.25 | 57.83 | 73.29 | 52.99 |
| TinyLlama v1.1 | **61.47** | **36.80** | 59.43 | 32.68 | **55.47** | 55.99 | **73.56** | 53.63 |
| TinyLlama v1.1 Math&code | 60.80 | 36.40 | **60.22** | **33.87** | 55.20 | 57.09 | 72.69 | **53.75** |
| TinyLlama v1.1 Chinese | 58.23 | 35.20 | 59.27 | 31.40 | 55.35 | 61.41 | 73.01 | 53.41 |</memex_pdf_image>

*   BIG-Bench Hard (BBH) (Suzgun et al., 2023): This is a subset of 23 challenging tasks from the BIG-Bench benchmark (Srivastava et al., 2022) designed to measure a language model''s abilities in complex instruction following. The models are evaluated in a 3-shot setting.
*   Discrete Reasoning Over Paragraphs (DROP) (Dua et al., 2019): This reading comprehension task measures a model''s math reasoning abilities. We evaluate the models in a 3-shot setting.
*   HumanEval (Zheng et al., 2023): This task is used to measure a model''s programming capabilities. The models are evaluated in a zero-shot setting.

The evaluation results are presented in Table 4. We observe that TinyLlama demonstrates better problem-solving skills compared to existing models. Moreover, after pretraining with a corpus containing more code and math data, TinyLlama v1.1 Math&Code can quickly obtain relevant ability and have a significant improvement in HumanEval and Drop compared to the other models, even though this model did not consume lots of code and math corpus at first 1.5T tokens.

<memex_pdf_image index="2" type="table" source_ref="none">
Table 4: Performance of problem-solving tasks on the InstructEval Benchmark.

| Model | MMLU (5-shot) | BBH (3-shot) | HumanEval (0-shot) | DROP (3-shot) | Avg. |
| :--- | :--- | :--- | :--- | :--- | :--- |
| OPT-1.3B | 24.90 | 28.57 | 0.00 | 14.32 | 16.95 |
| Pythia-1.0B | 25.70 | 28.19 | 1.83 | 4.25 | 14.99 |
| Pythia-1.4B | 25.41 | 29.01 | 4.27 | 12.27 | 17.72 |
| TinyLlama v1.0 | 25.34 | 29.65 | 9.15 | 15.34 | 19.87 |
| TinyLlama v1.1 | **26.58** | 29.27 | 6.71 | 15.21 | 19.44 |
| TinyLlama v1.1 Math&Code | 24.60 | 26.35 | **15.24** | **18.54** | **21.18** |
| TinyLlama v1.1 Chinese | 26.35 | **30.04** | 4.88 | 15.75 | 19.26 |</memex_pdf_image>

**Evaluation for Chinese tasks** To evaluate the Chinese understanding and reasoning ability of TinyLlama v1.1, we test our models with the following tasks: xwinograd (Emelin and Sennrich, 2021), xstorycloze (Lin et al., 2022), xnli (Conneau et al., 2018), and xcopa (Ponti et al., 2020). They are all multilingual multiple choice question answering tasks but we only consider Chinese in this evaluation exercise. We summarize the overall performance across a suite of benchmarks in Table 5. After continual pretraining on the Chinese corpus, we observe that TinyLlama v1.1 Chinese outperforms other models in most tasks. Surprisingly, we also find that TinyLlama v1.0 and TinyLlama v1.1 Math&Code can achieve a much better performance than the original TinyLlama v1.1. We initially hypothesize that involving more code data helps improving the multilingual abilities. Upon checking the starcoder and Proof Pile datasets, we discovered that approximately 3.5% of the Python corpus and 4% of the Jupyter corpus consist of Chinese text. This may explain the improvement in the Chinese benchmark performance for TinyLlama v1.0 and TinyLlama v1.1 Math&Code.

<memex_pdf_image index="3" type="table" source_ref="none">
Table 5: Zero-shot performance on Chinese understanding tasks.

| Model | xwinograd_zh | xstorycloze_zh | xnli_zh | xcopa_zh | Avg |
| :--- | :--- | :--- | :--- | :--- | :--- |
| OPT-1.3B | 54.96 | 48.38 | 33.45 | 53.00 | 47.45 |
| Pythia-1.0B | 60.31 | 48.97 | 33.77 | 55.20 | 49.56 |
| Pythia-1.4B | 60.51 | 50.56 | 35.38 | 53.00 | 49.86 |
| TinyLlama v1.0 | 68.45 | 54.53 | 33.69 | 56.80 | 53.37 |
| TinyLlama v1.1 | 55.75 | 47.98 | **34.70** | 51.40 | 47.46 |
| TinyLlama v1.1 Math&Code | 63.69 | 56.32 | 33.57 | 57.00 | 52.64 |
| TinyLlama v1.1 Chinese | **74.20** | **60.29** | 33.77 | **65.20** | **58.37** |</memex_pdf_image>', '2026-10-21T12:00:00.000Z'::timestamptz, '2026-10-21T12:00:00.000Z'::timestamptz),
    ('809c9683-b2bf-596e-89d0-39630560771e'::uuid, '5cba60e9-fe94-54cb-8008-9b82b6f23311'::uuid, 7, '# 4 Conclusion

In this paper, we introduce TinyLlama, an open-source, small-scale language model. With its compact architecture and promising performance, TinyLlama can enable end-user applications on mobile devices, and serve as a lightweight platform for testing a wide range of innovative ideas related to language models. We also additionally verify the effectiveness of multi-stage training and data schedule through our v1.1 series. To promote transparency in the open-source language model pre-training community, we have released all relevant information, including our pre-training code, intermediate model checkpoints, and the details of our data processing steps. We hope that TinyLlama will make a valuable contribution to the community as we aim to democratize language model research and provide useful insights for future research in this field.

## Acknowledgements

We express our gratitude to the open-source community for their strong support during the open, live phase of our research. Special thanks go to Qian Liu, Longxu Dou, Hai Leong Chieu, and Larry Law for their help to our project. We would like to thank the National Supercomputing Centre (NSCC) Singapore for their support in training our model v1.1. This research/project is supported by Ministry of Education, Singapore, under its Academic Research Fund (AcRF) Tier 2 Programme (MOE AcRF Tier 2 Award No.: MOE-T2EP20122-0011), Ministry of Education, Singapore, under its Tier 3 Programme (The Award No.: MOET320200004), the National Research Foundation Singapore and DSO National Laboratories under the AI Singapore Program (AISG Award No: AISG2-RP-2020-016), an AI Singapore PhD Scholarship (AISG Award No: AISG2-PhD-2021-08-007), an SUTD Kick-Starter Project (SKI 2021_03_11), and the grant RS-INSUR-00027-E0901-S00. Any opinions, findings and conclusions or recommendations expressed in this material are those of the authors and do not reflect the views of the funding agencies.

## References

Ainslie, J., Lee-Thorp, J., de Jong, M., Zemlyanskiy, Y., Lebron, F., and Sanghai, S. (2023). GQA: Training generalized multi-query transformer models from multi-head checkpoints. In *Proceedings of EMNLP*.

Anil, R., Dai, A. M., Firat, O., Johnson, M., Lepikhin, D., Passos, A., Shakeri, S., Taropa, E., Bailey, P., Chen, Z., Chu, E., Clark, J. H., Shafey, L. E., Huang, Y., Meier-Hellstern, K., Mishra, G., Moreira, E., Omernick, M., Robinson, K., Ruder, S., Tay, Y., Xiao, K., Xu, Y., Zhang, Y., Abrego, G. H., Ahn, J., Austin, J., Barham, P., Botha, J., Bradbury, J., Brahma, S., Brooks, K., Catasta, M., Cheng, Y., Cherry, C., Choquette-Choo, C. A., Chowdhery, A., Crepy, C., Dave, S., Dehghani, M., Dev, S., Devlin, J., Díaz, M., Du, N., Dyer, E., Feinberg, V., Feng, F., Fienber, V., Freitag, M., Garcia, X., Gehrmann, S., Gonzalez, L., Gur-Ari, G., Hand, S., Hashemi, H., Hou, L., Howland, J., Hu, A., Hui, J., Hurwitz, J., Isard, M., Ittycheriah, A., Jagielski, M., Jia, W., Kenealy, K., Krikun, M., Kudugunta, S., Lan, C., Lee, K., Lee, B., Li, E., Li, M., Li, W., Li, Y., Li, J., Lim, H., Lin, H., Liu, Z., Liu, F., Maggioni, M., Mahendru, A., Maynez, J., Misra, V., Moussalem, M., Nado, Z., Nham, J., Ni, E., Nyström, A., Parrish, A., Pellat, M., Polacek, M., Polozov, A., Pope, R., Qiao, S., Reif, E., Richter, B., Riley, P., Ros, A. C., Roy, A., Saeta, B., Samuel, R., Shelby, R., Slone, A., Smilkov, D., So, D. R., Sohn, D., Tokumine, S., Valter, D., Vasudevan, V., Vodrahalli, K., Wang, X., Wang, P., Wang, Z., Wang, T., Wieting, J., Wu, Y., Xu, K., Xu, Y., Xue, L., Yin, P., Yu, J., Zhang, Q., Zheng, S., Zheng, C., Zhou, W., Zhou, D., Petrov, S., and Wu, Y. (2023). Palm 2 technical report.

Azerbayev, Z., Schoelkopf, H., Paster, K., Santos, M. D., McAleer, S., Jiang, A. Q., Deng, J., Biderman, S., and Welleck, S. (2023). Llemma: An open language model for mathematics. *arXiv preprint arXiv:2310.10631*.

Bai, J., Bai, S., Chu, Y., Cui, Z., Dang, K., Deng, X., Fan, Y., Ge, W., Han, Y., Huang, F., Hui, B., Ji, L., Li, M., Lin, J., Lin, R., Liu, D., Liu, G., Lu, C., Lu, K., Ma, J., Men, R., Ren, X., Ren, X., Tan, C., Tan, S., Tu, J., Wang, P., Wang, S., Wang, W., Wu, S., Xu, B., Xu, J., Yang, A., Yang, H., Yang, J., Yang, S., Yao, Y., Yu, B., Yuan, H., Yuan, Z., Zhang, J., Zhang, X., Zhang, Y., Zhang, Z., Zhou, C., Zhou, J., Zhou, X., and Zhu, T. (2023). Qwen technical report.', '2026-10-21T12:00:00.000Z'::timestamptz, '2026-10-21T12:00:00.000Z'::timestamptz),
    ('009a581b-daef-5d4d-ba08-207d37d5ed34'::uuid, '5cba60e9-fe94-54cb-8008-9b82b6f23311'::uuid, 8, 'Bi, X., Chen, D., Chen, G., Chen, S., Dai, D., Deng, C., Ding, H., Dong, K., Du, Q., Fu, Z., et al. (2024). Deepseek llm: Scaling open-source language models with longtermism. *arXiv preprint arXiv:2401.02954*.

Biderman, S., Schoelkopf, H., Anthony, Q. G., Bradley, H., O’Brien, K., Hallahan, E., Khan, M. A., Purohit, S., Prashanth, U. S., Raff, E., et al. (2023). Pythia: A suite for analyzing large language models across training and scaling. In *Proceedings of ICML*.

Bisk, Y., Zellers, R., Gao, J., Choi, Y., et al. (2020). Piqa: Reasoning about physical commonsense in natural language. In *Proceedings of AAAI*.

Brown, T., Mann, B., Ryder, N., Subbiah, M., Kaplan, J. D., Dhariwal, P., Neelakantan, A., Shyam, P., Sastry, G., Askell, A., Agarwal, S., Herbert-Voss, A., Krueger, G., Henighan, T., Child, R., Ramesh, A., Ziegler, D., Wu, J., Winter, C., Hesse, C., Chen, M., Sigler, E., Litwin, M., Gray, S., Chess, B., Clark, J., Berner, C., McCandlish, S., Radford, A., Sutskever, I., and Amodei, D. (2020). Language models are few-shot learners. In *Proceedings of NeurIPS*.

Chia, Y. K., Hong, P., Bing, L., and Poria, S. (2023). INSTRUCTEVAL: towards holistic evaluation of instruction-tuned large language models. *CoRR*, abs/2306.04757.

Chowdhery, A., Narang, S., Devlin, J., Bosma, M., Mishra, G., Roberts, A., Barham, P., Chung, H. W., Sutton, C., Gehrmann, S., et al. (2022). Palm: Scaling language modeling with pathways. *arXiv preprint arXiv:2204.02311*.

Clark, C., Lee, K., Chang, M.-W., Kwiatkowski, T., Collins, M., and Toutanova, K. (2019). BoolQ: Exploring the surprising difficulty of natural yes/no questions. In *Proceedings of NAACL*.

Clark, P., Cowhey, I., Etzioni, O., Khot, T., Sabharwal, A., Schoenick, C., and Tafjord, O. (2018). Think you have solved question answering? try arc, the ai2 reasoning challenge. *arXiv preprint arXiv:1803.05457*.

Conneau, A., Rinott, R., Lample, G., Williams, A., Bowman, S., Schwenk, H., and Stoyanov, V. (2018). XNLI: Evaluating cross-lingual sentence representations. In Riloff, E., Chiang, D., Hockenmaier, J., and Tsujii, J., editors, *Proceedings of EMNLP*, pages 2475–2485, Brussels, Belgium. Association for Computational Linguistics.

Dao, T. (2023). Flashattention-2: Faster attention with better parallelism and work partitioning. *arXiv preprint arXiv:2307.08691*.

Dauphin, Y. N., Fan, A., Auli, M., and Grangier, D. (2017). Language modeling with gated convolutional networks. In *Proceedings of ICML*.

Dua, D., Wang, Y., Dasigi, P., Stanovsky, G., Singh, S., and Gardner, M. (2019). DROP: A reading comprehension benchmark requiring discrete reasoning over paragraphs. In *Proceedings of NAACL*.

Emelin, D. and Sennrich, R. (2021). Wino-X: Multilingual Winograd schemas for commonsense reasoning and coreference resolution. In Moens, M.-F., Huang, X., Specia, L., and Yih, S. W.-t., editors, *Proceedings of EMNLP*, pages 8517–8532, Online and Punta Cana, Dominican Republic. Association for Computational Linguistics.

Gao, L., Tow, J., Abbasi, B., Biderman, S., Black, S., DiPofi, A., Foster, C., Golding, L., Hsu, J., Le Noac’h, A., Li, H., McDonell, K., Muennighoff, N., Ociepa, C., Phang, J., Reynolds, L., Schoelkopf, H., Skowron, A., Sutawika, L., Tang, E., Thite, A., Wang, B., Wang, K., and Zou, A. (2023). A framework for few-shot language model evaluation.

Hendrycks, D., Burns, C., Basart, S., Zou, A., Mazeika, M., Song, D., and Steinhardt, J. (2021). Measuring massive multitask language understanding. In *Proceedings of ICLR*.

Hoffmann, J., Borgeaud, S., Mensch, A., Buchatskaya, E., Cai, T., Rutherford, E., de las Casas, D., Hendricks, L. A., Welbl, J., Clark, A., Hennigan, T., Noland, E., Millican, K., van den Driessche, G., Damoc, B., Guy, A., Osindero, S., Simonyan, K., Elsen, E., Vinyals, O., Rae, J. W., and Sifre, L. (2022). Training compute-optimal large language models. In *Proceedings of NeurIPS*.

8', '2026-10-21T12:00:00.000Z'::timestamptz, '2026-10-21T12:00:00.000Z'::timestamptz),
    ('4b4871a0-6960-55f5-aa83-cec438bb8b72'::uuid, '5cba60e9-fe94-54cb-8008-9b82b6f23311'::uuid, 9, 'Hu, S., Tu, Y., Han, X., He, C., Cui, G., Long, X., Zheng, Z., Fang, Y., Huang, Y., Zhao, W., et al. (2024). Minicpm: Unveiling the potential of small language models with scalable training strategies. *arXiv preprint arXiv:2404.06395*.

Kaplan, J., McCandlish, S., Henighan, T., Brown, T. B., Chess, B., Child, R., Gray, S., Radford, A., Wu, J., and Amodei, D. (2020). Scaling laws for neural language models. *arXiv preprint arXiv:2001.08361*.

Lefaudeux, B., Massa, F., Liskovich, D., Xiong, W., Caggiano, V., Naren, S., Xu, M., Hu, J., Tintore, M., Zhang, S., Labatut, P., and Haziza, D. (2022). xformers: A modular and hackable transformer modelling library. https://github.com/facebookresearch/xformers.

Li, R., allal, L. B., Zi, Y., Muennighoff, N., Kocetkov, D., Mou, C., Marone, M., Akiki, C., LI, J., Chim, J., Liu, Q., Zheltonozhskii, E., Zhuo, T. Y., Wang, T., Dehaene, O., Lamy-Poirier, J., Monteiro, J., Gontier, N., Yee, M.-H., Umapathi, L. K., Zhu, J., Lipkin, B., Oblokulov, M., Wang, Z., Murthy, R., Stillerman, J. T., Patel, S. S., Abulkhanov, D., Zocca, M., Dey, M., Zhang, Z., Bhattacharyya, U., Yu, W., Luccioni, S., Villegas, P., Zhdanov, F., Lee, T., Timor, N., Ding, J., Schlesinger, C. S., Schoelkopf, H., Ebert, J., Dao, T., Mishra, M., Gu, A., Anderson, C. J., Dolan-Gavitt, B., Contractor, D., Reddy, S., Fried, D., Bahdanau, D., Jernite, Y., Ferrandis, C. M., Hughes, S., Wolf, T., Guha, A., Werra, L. V., and de Vries, H. (2023). Starcoder: may the source be with you! *Transactions on Machine Learning Research*.

Lightning-AI (2023). Lit-gpt.

Lin, X. V., Mihaylov, T., Artetxe, M., Wang, T., Chen, S., Simig, D., Ott, M., Goyal, N., Bhosale, S., Du, J., Pasunuru, R., Shleifer, S., Koura, P. S., Chaudhary, V., O’Horo, B., Wang, J., Zettlemoyer, L., Kozareva, Z., Diab, M., Stoyanov, V., and Li, X. (2022). Few-shot learning with multilingual generative language models. In Goldberg, Y., Kozareva, Z., and Zhang, Y., editors, *Proceedings of EMNLP*, pages 9019–9052, Abu Dhabi, United Arab Emirates. Association for Computational Linguistics.

Loshchilov, I. and Hutter, F. (2019). Decoupled weight decay regularization. In *Proceedings of ICLR*.

Mihaylov, T., Clark, P., Khot, T., and Sabharwal, A. (2018). Can a suit of armor conduct electricity? a new dataset for open book question answering. In *Proceedings of EMNLP*.

OpenAI (2023). Gpt-4 technical report. *arXiv preprint arXiv:2303.08774*.

Ponti, E. M., Glavaš, G., Majewska, O., Liu, Q., Vulić, I., and Korhonen, A. (2020). XCOPA: A multilingual dataset for causal commonsense reasoning. In Webber, B., Cohn, T., He, Y., and Liu, Y., editors, *Proceedings of EMNLP*, pages 2362–2376, Online. Association for Computational Linguistics.

Sakaguchi, K., Bras, R. L., Bhagavatula, C., and Choi, Y. (2021). Winogrande: An adversarial winograd schema challenge at scale. *Communications of the ACM*, 64(9):99–106.

Shazeer, N. (2020). GLU variants improve transformer. *CoRR*, abs/2002.05202.

Soboleva, D., Al-Khateeb, F., Myers, R., Steeves, J. R., Hestness, J., and Dey, N. (2023). SlimPajama: A 627B token cleaned and deduplicated version of RedPajama.

Srivastava, A., Rastogi, A., Rao, A., Shoeb, A. A. M., Abid, A., Fisch, A., Brown, A. R., Santoro, A., Gupta, A., Garriga-Alonso, A., et al. (2022). Beyond the imitation game: Quantifying and extrapolating the capabilities of language models. *arXiv preprint arXiv:2206.04615*.

Su, J., Lu, Y., Pan, S., Murtadha, A., Wen, B., and Liu, Y. (2021). Roformer: Enhanced transformer with rotary position embedding. *arXiv preprint arXiv:2104.09864*.

Suzgun, M., Scales, N., Schärli, N., Gehrmann, S., Tay, Y., Chung, H. W., Chowdhery, A., Le, Q., Chi, E., Zhou, D., and Wei, J. (2023). Challenging BIG-bench tasks and whether chain-of-thought can solve them. In *Findings of ACL*.

Thaddée, Y. T. (2023). Chinchilla’s death. https://espadrine.github.io/blog/posts/chinchilla-s-death.html.

9', '2026-10-21T12:00:00.000Z'::timestamptz, '2026-10-21T12:00:00.000Z'::timestamptz),
    ('e28b48f0-2362-5d03-a10e-244113308e4c'::uuid, '5cba60e9-fe94-54cb-8008-9b82b6f23311'::uuid, 10, 'Together Computer (2023). Redpajama: an open dataset for training large language models.

Touvron, H., Lavril, T., Izacard, G., Martinet, X., Lachaux, M.-A., Lacroix, T., Rozière, B., Goyal, N., Hambro, E., Azhar, F., et al. (2023a). Llama: Open and efficient foundation language models. *arXiv preprint arXiv:2302.13971*.

Touvron, H., Martin, L., Stone, K., Albert, P., Almahairi, A., Babaei, Y., Bashlykov, N., Batra, S., Bhargava, P., Bhosale, S., et al. (2023b). Llama 2: Open foundation and fine-tuned chat models. *arXiv preprint arXiv:2307.09288*.

Vaswani, A., Shazeer, N., Parmar, N., Uszkoreit, J., Jones, L., Gomez, A. N., Kaiser, L., and Polosukhin, I. (2017). Attention is all you need. In *Proceedings of NeurIPS*.

Wei, J., Wang, X., Schuurmans, D., Bosma, M., Chi, E., Le, Q., and Zhou, D. (2022). Chain of thought prompting elicits reasoning in large language models. In *Proceedings of NeurIPS*.

Wei, T., Zhao, L., Zhang, L., Zhu, B., Wang, L., Yang, H., Li, B., Cheng, C., Lü, W., Hu, R., et al. (2023). Skywork: A more open bilingual foundation model. *arXiv preprint arXiv:2310.19341*.

Zellers, R., Holtzman, A., Bisk, Y., Farhadi, A., and Choi, Y. (2019). HellaSwag: Can a machine really finish your sentence? In *Proceedings of the ACL*.

Zhang, B. and Sennrich, R. (2019). Root mean square layer normalization. In *Proceedings of NeurIPS*.

Zhang, S., Roller, S., Goyal, N., Artetxe, M., Chen, M., Chen, S., Dewan, C., Diab, M., Li, X., Lin, X. V., et al. (2022). Opt: Open pre-trained transformer language models. *arXiv preprint arXiv:2205.01068*.

Zheng, Q., Xia, X., Zou, X., Dong, Y., Wang, S., Xue, Y., Shen, L., Wang, Z., Wang, A., Li, Y., Su, T., Yang, Z., and Tang, J. (2023). Codegeex: A pre-trained model for code generation with multilingual benchmarking on humaneval-x. In *Proceedings of the 29th ACM SIGKDD Conference on Knowledge Discovery and Data Mining, KDD 2023, Long Beach, CA, USA, August 6-10, 2023*, pages 5673–5684. ACM.

Based on this observation, we reduced the number of tokens to 2T in total in the second run. Instead of training a single base model, we first pretrained the model for 1.5T tokens and then continually pretrained it with different types of corpora. This resulted in three variants, TinyLlama v1.1, TinyLlama v1.1 Math&Code and TinyLlama v1.1 Chinese.

# A Data sampling ratio for TinyLlama v1.1

The data sampling ratio for TinyLlama v1.1 Math&Code and Chinese model are shown in Table 6 and 7.

<memex_pdf_image index="1" type="table" source_ref="none">
Table 6: Data sampling ratio for TinyLlama-Math&Code
Columns: Basic pretraining, Continual pretraining with specific domain, Cooldown
Rows: Slimpajama (100.0%, 75.0%, 75.0%), Starcoder (-, 15.0%, 15.0%), Proof pile (-, 10.0%, 10.0%)
</memex_pdf_image>

<memex_pdf_image index="2" type="table" source_ref="none">
Table 7: Data sampling ratio for TinyLlama-v1.1-Chinese
Columns: Basic pretraining, Continual pretraining with specific domain, Cooldown
Rows: Slimpajama (100.0%, 50.0%, 50.0%), Skypile (-, 50.0%, 50.0%)
</memex_pdf_image>', '2026-10-21T12:00:00.000Z'::timestamptz, '2026-10-21T12:00:00.000Z'::timestamptz)
on conflict (content_entity_id, page_number) do update set
    text = excluded.text,
    updated_at = excluded.updated_at;

commit;
